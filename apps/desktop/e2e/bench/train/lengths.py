"""How long the training rows are, in the model's own tokens.

    python lengths.py --model <base model dir> --data <data dir> [--max 1024]

mlx-lm cuts a row that is longer than `max_seq_length` (lora.yaml) at its
end, and a row ends with its answer: the model would learn a prompt whose
answer is missing or cut short. A prompt that grows (model v5's lists the
person's calendars and to-do lists) is measured here before a run is
started. Rows are rendered as mlx-lm renders a chat row, through the
model's chat template; the jobs are told apart by the prompt's first line.
Prints each job's rows, median, 99th percentile and longest, and exits 1
when a row passes the limit.
"""

import argparse
import json
import sys
from collections import defaultdict
from pathlib import Path

from transformers import AutoTokenizer


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--model", required=True)
    parser.add_argument("--data", required=True)
    parser.add_argument("--max", type=int, default=1024)
    args = parser.parse_args()

    tokenizer = AutoTokenizer.from_pretrained(args.model)
    by_job: dict[str, list[int]] = defaultdict(list)
    over = 0
    for name in ("train.jsonl", "valid.jsonl"):
        path = Path(args.data) / name
        if not path.exists():
            continue
        for line in path.read_text(encoding="utf-8").splitlines():
            if not line:
                continue
            messages = json.loads(line)["messages"]
            tokens = len(tokenizer.apply_chat_template(messages, tokenize=True, return_dict=False))
            job = messages[0]["content"].split("\n", 1)[0]
            by_job[job].append(tokens)
            over += tokens > args.max

    for job, counts in sorted(by_job.items()):
        counts.sort()
        median = counts[len(counts) // 2]
        late = counts[min(len(counts) - 1, (len(counts) * 99) // 100)]
        print(f"{job}\n  rows {len(counts)} · median {median} · 99th {late} · longest {counts[-1]}")
    print(f"rows over {args.max} tokens: {over}")
    if over > 0:
        sys.exit(1)


if __name__ == "__main__":
    main()
