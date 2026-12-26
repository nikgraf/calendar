# The sweep's runner

You start jobs; you never check a hook or touch the calendar repo yourself.
`S` is `~/react-tla-examples/hook-checks/sweep.mjs`. Nik's limits, which the
script keeps: at most two jobs at the same time, and none new while 20 pull
requests are open (a running job without one counts as one). Finished threads may stay unsettled.

1. `node $S status`.
2. For each running job, read its thread (`t3_thread_read`, newest messages).
   - It is running, waits on CI or a review, or changed in the last 90
     minutes: leave it.
   - It ended and said it is finished, but the job is still listed: do what
     TASK.md, "End", leaves open only if it is one script command.
   - It stopped halfway (a restart, a limit, a question TASK.md answers):
     send it "Continue job <id> from where you stopped, by
     ~/react-tla-examples/hook-checks/TASK.md." and run `node $S nudge <id>`.
     After three nudges run `node $S stall <id> <why>` instead.
   - No thread is noted: look for "Hook sweep <id>" in the thread list and
     note it with `node $S thread <id> <threadId>`; if there is none, start
     it as in step 3.
3. `node $S claim`, and start what it prints. Repeat until it answers
   `blocked`, so that both slots are filled.
   - `"kind": "existing thread"`: send its `message` to its `thread`
     (`t3_thread_send`, mode auto).
   - `"kind": "new thread"`: `t3_thread_launch` with the title
     "Hook sweep <id>: <the files' names, short>", `clientRequestId`
     "hook-sweep-<id>", `workspaceStrategy` {type: "worktree", baseRef:
     "origin/main", startFromOrigin: true, branch: <branch>, repositories:
     [{path: "calendar"}]} and the message:
     "Read `~/react-tla-examples/hook-checks/TASK.md` and do job <id>, on
     these files: <files, one per line>". Then `node $S thread <id> <threadId>`.
4. `node $S render` when nothing was claimed.

End with one line: what runs, what you started, why nothing started. If the
script fails, say with what, and change nothing. When every file is checked
and nothing runs, there is nothing to do: later changes come back by
themselves.
