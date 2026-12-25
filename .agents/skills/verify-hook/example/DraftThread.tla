---- MODULE DraftThread ----
\* The request protocol of useDraftThread (calendar/packages/app-state/src/draftThread.ts).
\* request, busy, searching and unscoped are the hook's own variables. `asked` is a
\* ghost: what the person still wants of each phrase, kept without the counters.
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS Turns,      \* phrases said, at most
          MaxHands,   \* Undo and scope changes, at most
          Fixed,      \* dropSlots asks whether the search is still the latest request
          Gated,      \* the caller sends one phrase at a time (dictation.ts `sending`)
          Fault
VARIABLES saved, request, busy, searching, unscoped, thread, turn, sending, hands,
          asked, was, batch, op
vars == <<saved, request, busy, searching, unscoped, thread, turn, sending, hands,
          asked, was, batch, op>>

T == 1..Turns
Apply(th, a) ==
  IF a.op = "land" THEN Append(th, a.t)
  ELSE IF a.op = "start" THEN <<a.t>>
  ELSE IF th = <<>> THEN th ELSE SubSeq(th, 1, Len(th) - 1)
Same(x) == x
Hook == INSTANCE UseReducerContract WITH Initialize <- Same, Reduce <- Apply

Unsaid == [kind |-> "none", mine |-> 0, on |-> FALSE, stage |-> "none", result |-> "none"]
Init ==
  /\ saved \in BOOLEAN
  /\ request = 0 /\ busy = FALSE /\ searching = 0 /\ unscoped = 0
  /\ thread = <<>> /\ turn = [t \in T |-> Unsaid] /\ sending = 0 /\ hands = 0
  /\ asked = [t \in T |-> "no"] /\ was = <<>> /\ batch = <<>>
  /\ op = [name |-> "open", t |-> 0, arg |-> "none"]

InFlight(t) == turn[t].stage \in {"model", "lookup"}
HasDraft == saved \/ Len(thread) > 0
Dispatch(actions) ==
  /\ was' = thread /\ batch' = actions
  /\ thread' = (IF actions = <<>> THEN thread
                ELSE IF Fault = "closure" /\ actions[1].op = "land" THEN <<actions[1].t>>
                ELSE Apply(thread, actions[1]))
LetGo(kinds, to) ==
  [t \in T |-> IF InFlight(t) /\ asked[t] \in {"live", "scope"} /\ turn[t].kind \in kinds
               THEN to ELSE asked[t]]
All == {"first", "change", "find"}

\* phrase(): route, refine and place up to their first await.
Say(t, words) ==
  LET kind == IF words = "find" THEN "find" ELSE IF HasDraft THEN "change" ELSE "first"
      mine == IF kind = "first" THEN request ELSE request + 1 IN
  /\ turn[t].stage = "none" /\ \A s \in T : s < t => turn[s].stage # "none"
  /\ Gated => sending = 0
  /\ request' = mine
  /\ busy' = (IF kind = "first" THEN busy ELSE TRUE)
  /\ searching' = (IF kind = "find" THEN mine ELSE searching)
  /\ turn' = [turn EXCEPT ![t] = [kind |-> kind, mine |-> mine, on |-> HasDraft,
                                  stage |-> "model", result |-> "none"]]
  /\ sending' = t
  /\ asked' = [LetGo(All, "letgo") EXCEPT ![t] = "live"]
  /\ op' = [name |-> "say", t |-> t, arg |-> words]
  /\ Dispatch(<<>>) /\ UNCHANGED <<saved, unscoped, hands>>

\* The turn returns; its `finally` runs in the same task.
End(t, result, actions) ==
  /\ turn' = [turn EXCEPT ![t].stage = "done", ![t].result = result]
  /\ sending' = (IF sending = t THEN 0 ELSE sending)
  /\ searching' = (IF turn[t].kind = "find" /\ searching = turn[t].mine THEN 0 ELSE searching)
  /\ busy' = (IF turn[t].kind # "first" /\ (turn[t].mine = request \/ Fault = "finally")
              THEN FALSE ELSE busy)
  /\ request' = (IF turn[t].kind = "first" /\ actions # <<>> THEN request + 1 ELSE request)
  /\ Dispatch(actions) /\ UNCHANGED <<saved, unscoped, hands, asked>>

Current(t) == turn[t].mine = request
Landing(t) == <<[op |-> IF turn[t].on THEN "land" ELSE "start", t |-> t]>>

\* The model answers: `ok`, a `reject`ion with its reason, or it `fail`s.
Answer(t, how) ==
  /\ turn[t].stage = "model"
  /\ op' = [name |-> "answer", t |-> t, arg |-> how]
  /\ IF how = "fail" THEN End(t, "message", <<>>)
     ELSE IF ~Current(t) THEN
       End(t, IF turn[t].kind = "find" /\ unscoped = turn[t].mine /\ Fault # "mute"
              THEN "scope" ELSE "silent", <<>>)
     ELSE IF how = "reject" THEN
       End(t, IF Fault = "swallow" /\ turn[t].kind = "find" THEN "silent" ELSE "message", <<>>)
     ELSE IF turn[t].kind = "find" THEN End(t, "landed", Landing(t))
     ELSE /\ turn' = [turn EXCEPT ![t].stage = "lookup"] /\ Dispatch(<<>>)
          /\ UNCHANGED <<saved, request, busy, searching, unscoped, sending, hands, asked>>

\* The place its words name is looked up: the second await.
Lookup(t) ==
  /\ turn[t].stage = "lookup"
  /\ op' = [name |-> "lookup", t |-> t, arg |-> "none"]
  /\ IF Current(t) \/ (Fault = "stale" /\ turn[t].kind = "change") THEN End(t, "landed", Landing(t))
     ELSE End(t, "silent", <<>>)

\* Dictation takes its phrase back to read it grown: `drop`, and the field is free.
Drop ==
  /\ sending # 0
  /\ request' = request + 1 /\ busy' = FALSE /\ sending' = 0
  /\ asked' = LetGo(All, "letgo")
  /\ op' = [name |-> "drop", t |-> 0, arg |-> "none"]
  /\ Dispatch(<<>>) /\ UNCHANGED <<saved, searching, unscoped, turn, hands>>

Undo ==
  /\ hands < MaxHands /\ hands' = hands + 1
  /\ request' = request + 1 /\ busy' = FALSE
  /\ asked' = LetGo(All, "letgo")
  /\ op' = [name |-> "undo", t |-> 0, arg |-> "none"]
  /\ Dispatch(<<[op |-> "undo", t |-> 0]>>)
  /\ UNCHANGED <<saved, searching, unscoped, turn, sending>>

\* dropSlots: a saved series' "Apply to" changed.
Scope ==
  LET hit == IF Fixed THEN searching # 0 /\ searching = request ELSE searching # 0 IN
  /\ saved /\ hands < MaxHands /\ hands' = hands + 1
  /\ unscoped' = (IF hit THEN searching ELSE unscoped)
  /\ request' = (IF hit THEN request + 1 ELSE request)
  /\ busy' = (IF hit THEN FALSE ELSE busy)
  /\ asked' = LetGo({"find"}, "scope")
  /\ op' = [name |-> "scope", t |-> 0, arg |-> "none"]
  /\ Dispatch(<<>>) /\ UNCHANGED <<saved, searching, turn, sending>>

Next ==
  \/ \E t \in T, words \in {"change", "find"} : Say(t, words)
  \/ \E t \in T, how \in {"ok", "reject", "fail"} : Answer(t, how)
  \/ \E t \in T : Lookup(t)
  \/ Drop \/ Undo \/ Scope
Spec == Init /\ [][Next]_vars

Done(t) == turn[t].stage = "done"
\* Words the person let go of never land.
OnlyAsked == \A t \in T : turn[t].result = "landed" => asked[t] = "live"
\* Words the person still wants land or are answered: never lost in silence.
NoneLost == \A t \in T : Done(t) /\ asked[t] = "live" => turn[t].result \in {"landed", "message"}
\* A search let go of by a new scope says so.
ScopeSaid == \A t \in T : Done(t) /\ asked[t] = "scope" => turn[t].result \in {"scope", "message"}
\* busy exactly while a wanted change or search is out: never stuck, never early.
BusyExact == busy <=> \E t \in T : InFlight(t) /\ turn[t].kind # "first" /\ asked[t] = "live"
\* Each publication folds the functional updates over the latest state (React's contract).
ThreadFolds ==
  IF batch = <<>> THEN thread = was
  ELSE Hook!Dispatch("event", was, batch, thread, 1, IF thread # was THEN 1 ELSE 0)

\* Reachability: each must be violated.
NeverLands == \A t \in T : turn[t].kind = "find" => turn[t].result # "landed"
NeverScoped == \A t \in T : turn[t].result # "scope"
\* An older search still out, its successor a wanted change, and the scope moves.
NeverRace == ~(op.name = "scope" /\ \E s, t \in T : s < t /\ InFlight(s) /\ InFlight(t)
                 /\ turn[s].kind = "find" /\ turn[t].kind = "change" /\ asked[t] = "live")
====
