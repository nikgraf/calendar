---- MODULE Replay ----
\* Walks recorded runs of the real hook through DraftThread. Every row must be a model
\* step with the same observation, and offer exactly the inputs the model offers.
EXTENDS DraftThread, TLC
CONSTANT Traces
VARIABLES word, at
Row == Traces[word][at]
Offers ==
  {<<"say", t, w>> : t \in {u \in T : (Gated => sending = 0) /\ turn[u].stage = "none"
                                  /\ \A s \in T : s < u => turn[s].stage # "none"},
                     w \in {"change", "find"}}
  \cup {<<"answer", t, h>> : t \in {u \in T : turn[u].stage = "model"}, h \in {"ok", "reject", "fail"}}
  \cup {<<"lookup", t, "none">> : t \in {u \in T : turn[u].stage = "lookup"}}
  \cup (IF sending # 0 THEN {<<"drop", 0, "none">>} ELSE {})
  \cup (IF hands < MaxHands THEN {<<"undo", 0, "none">>} ELSE {})
  \cup (IF hands < MaxHands /\ saved THEN {<<"scope", 0, "none">>} ELSE {})
Seen == /\ busy = Row.busy /\ thread = Row.thread
        /\ [t \in T |-> turn[t].result] = Row.results /\ Offers = Row.offers
RInit == /\ Init /\ word \in 1..Len(Traces) /\ at = 1 /\ saved = Traces[word][1].saved
RNext ==
  \/ /\ Seen /\ at < Len(Traces[word]) /\ at' = at + 1 /\ word' = word /\ Next
     /\ op'.name = Traces[word][at'].name /\ op'.t = Traces[word][at'].t /\ op'.arg = Traces[word][at'].arg
  \/ /\ Seen /\ at = Len(Traces[word]) /\ UNCHANGED <<vars, word, at>>
RSpec == RInit /\ [][RNext]_<<vars, word, at>>
Conforms == Seen
NotAllRead == ~(at = Len(Traces[word]) /\ Seen)
====
