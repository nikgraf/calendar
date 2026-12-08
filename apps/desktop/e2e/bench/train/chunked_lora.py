"""`mlx_lm.lora` with Qwen3.5's recurrent layers trained in chunks.

    python chunked_lora.py -c lora.yaml --model <dir> --train --data <dir> ...
    python chunked_lora.py --check

Three of Qwen3.5's four layers run the gated delta rule. MLX evaluates it
with a Metal kernel that has no gradient, so in training mlx-lm falls back
to a loop over the tokens (`gated_delta_ops`), which keeps about five
megabytes per token and layer for the backward pass: rows of 1,536 tokens
need 50 GB, more than a 48 GB Mac holds. This runs the same recurrence 64
tokens at a time, as linear-attention layers are trained elsewhere (the WY
form of the delta rule): the state is kept only between chunks, and the
loop runs once a chunk. The arguments are mlx-lm's own; only training
changes (generation keeps the kernel), and an adapter trained here loads
and fuses like any other.

`--check` compares the chunked form with mlx-lm's loop on random inputs,
outputs, last state and gradients, and exits 1 on a difference. It draws
keys that point the same way as well (`aligned`), as trained keys often
do and random ones never: an inverse built as a product of powers passed
on random keys and trained to NaN on real ones. On the CPU they agree to
1e-6. On the GPU they differ by about 2e-3, because
the GPU's float32 matrix products (which the chunks lean on, and the loop
does not) are that far from the CPU's; the layer rounds its output to
bfloat16, whose steps are 4e-3, so the check allows 1e-2 there.
"""

import sys
from typing import Optional, Tuple

import mlx.core as mx
import mlx.nn as nn
import mlx_lm.lora
import mlx_lm.models.qwen3_5 as qwen3_5
from mlx_lm.models import gated_delta

CHUNK = 64


def _unit_lower_inverse(A: mx.array) -> mx.array:
    """
    (I + A)^-1 for A strictly lower triangular, [..., C, C] with C a power of two.

    Blocks double in size: the inverse of [[M1, 0], [A21, M2]] is
    [[X1, 0], [-X2 A21 X1, X2]], from the halves' inverses X1 and X2. Every
    product is of bounded matrices. The shorter route, (I - A)(I + A^2)(I + A^4)…,
    sums binomially large powers that cancel, and is wrong in float32 as soon
    as a chunk's keys point the same way.
    """
    *lead, size, _ = A.shape
    X = mx.ones((*lead, size, 1, 1))
    s = 1
    while s < size:
        n = size // (2 * s)
        blocks = mx.diagonal(A.reshape(*lead, n, 2 * s, n, 2 * s), axis1=-4, axis2=-2)
        below = mx.moveaxis(blocks, -1, -3)[..., s:, :s]
        X1, X2 = X[..., 0::2, :, :], X[..., 1::2, :, :]
        top = mx.concatenate([X1, mx.zeros_like(X1)], axis=-1)
        bottom = mx.concatenate([-(X2 @ below @ X1), X2], axis=-1)
        X = mx.concatenate([top, bottom], axis=-2)
        s *= 2
    return X[..., 0, :, :]


def _chunked(
    q: mx.array,
    k: mx.array,
    v: mx.array,
    log_g: mx.array,
    beta: mx.array,
    state: mx.array,
) -> Tuple[mx.array, mx.array]:
    """
    The gated delta rule over [B, T, H, D] inputs, a chunk at a time.

    `log_g` is the log of each token's decay and `beta` its write strength,
    both [B, T, H]; `state` is mlx-lm's [B, H, Dv, Dk]. A token padded on
    (or masked out) has no decay and writes nothing.
    """
    B, T, H, Dk = q.shape
    Dv = v.shape[-1]
    dtype = q.dtype
    pad = (-T) % CHUNK
    q, k, v, log_g, beta = (x.astype(mx.float32) for x in (q, k, v, log_g, beta))
    if pad:
        q, k, v = (mx.pad(x, [(0, 0), (0, pad), (0, 0), (0, 0)]) for x in (q, k, v))
        log_g, beta = (mx.pad(x, [(0, 0), (0, pad), (0, 0)]) for x in (log_g, beta))
    N = (T + pad) // CHUNK

    def chunks(x: mx.array) -> mx.array:
        return x.reshape(B, N, CHUNK, H, -1).transpose(0, 3, 1, 2, 4)

    q, k, v = chunks(q), chunks(k), chunks(v)
    log_g = log_g.reshape(B, N, CHUNK, H).transpose(0, 3, 1, 2)
    beta = beta.reshape(B, N, CHUNK, H).transpose(0, 3, 1, 2)

    # Decay from token j to token i of a chunk, i at or after j: at most 1.
    gc = mx.cumsum(log_g, axis=-1)
    lower = mx.tril(mx.ones((CHUNK, CHUNK), dtype=mx.bool_))
    strictly = mx.tril(mx.ones((CHUNK, CHUNK), dtype=mx.bool_), k=-1)
    diff = gc[..., :, None] - gc[..., None, :]
    decay = mx.where(lower, mx.exp(mx.where(lower, diff, 0.0)), 0.0)

    k_beta = k * beta[..., None]
    inverse = _unit_lower_inverse(mx.where(strictly, (k_beta @ k.swapaxes(-1, -2)) * decay, 0.0))
    u = inverse @ (v * beta[..., None])
    w = inverse @ (k_beta * mx.exp(gc)[..., None])
    within = mx.where(lower, (q @ k.swapaxes(-1, -2)) * decay, 0.0)

    S = state.astype(mx.float32).swapaxes(-1, -2)  # [B, H, Dk, Dv]
    outs = []
    for i in range(N):
        fresh = u[:, :, i] - w[:, :, i] @ S
        outs.append((q[:, :, i] * mx.exp(gc[:, :, i])[..., None]) @ S + within[:, :, i] @ fresh)
        last = gc[:, :, i, -1]
        carried = k[:, :, i] * mx.exp(last[..., None] - gc[:, :, i])[..., None]
        S = S * mx.exp(last)[..., None, None] + carried.swapaxes(-1, -2) @ fresh
    y = mx.stack(outs, axis=2).transpose(0, 2, 3, 1, 4).reshape(B, N * CHUNK, H, Dv)
    return y[:, :T].astype(dtype), S.swapaxes(-1, -2)


_kernel_update = gated_delta.gated_delta_update


def gated_delta_update(
    q: mx.array,
    k: mx.array,
    v: mx.array,
    a: mx.array,
    b: mx.array,
    A_log: mx.array,
    dt_bias: mx.array,
    state: Optional[mx.array] = None,
    mask: Optional[mx.array] = None,
    *,
    use_kernel: bool = True,
    lower_bound: float | None = None,
    allow_neg_eigval: bool = False,
) -> Tuple[mx.array, mx.array]:
    """mlx-lm's `gated_delta_update`, chunked where it would loop (training)."""
    if use_kernel:
        return _kernel_update(
            q,
            k,
            v,
            a,
            b,
            A_log,
            dt_bias,
            state,
            mask,
            use_kernel=use_kernel,
            lower_bound=lower_bound,
            allow_neg_eigval=allow_neg_eigval,
        )
    beta = mx.sigmoid(b)
    if allow_neg_eigval:
        beta = beta * 2.0
    rate = mx.exp(A_log.astype(mx.float32))
    if lower_bound is None:
        log_g = -rate * nn.softplus(a + dt_bias)
    else:
        log_g = lower_bound * mx.sigmoid(rate * (a.astype(mx.float32) + dt_bias))
    B, _, Hk, Dk = q.shape
    Hv, Dv = v.shape[-2:]
    if state is None:
        state = mx.zeros((B, Hv, Dv, Dk), dtype=mx.float32)
    if (repeat := Hv // Hk) > 1:
        q = mx.repeat(q, repeat, -2)
        k = mx.repeat(k, repeat, -2)
    if mask is not None:
        log_g = mx.where(mask[..., None], log_g, 0.0)
        beta = mx.where(mask[..., None], beta, 0.0)
    return _chunked(q, k, v, log_g, beta, state)


def check_on(device: mx.Device, tolerance: float, aligned: bool) -> bool:
    """
    The chunked form against mlx-lm's loop: outputs, last state and gradients.

    `aligned` draws keys that point nearly the same way, strong writes and
    slow decay, as a trained layer's often do: the case random keys miss.
    """
    mx.set_default_device(device)
    mx.random.seed(3)
    B, T, H, D = 2, 150, 4, 128
    q = mx.random.normal((B, T, H, D))
    k = mx.random.normal((B, T, H, D))
    if aligned:
        k = mx.random.normal((B, 1, H, D)) + 0.05 * k
    q, k = gated_delta.normalize_qk(q, k, inv_scale=D**-0.5, eps=1e-6)
    v = mx.random.normal((B, T, H, D))
    a = mx.random.normal((B, T, H)) - (4.0 if aligned else 0.0)
    b = mx.random.normal((B, T, H)) + (3.0 if aligned else 0.0)
    A_log = mx.random.normal((H,)) * 0.5
    dt_bias = mx.random.normal((H,)) * 0.5
    state = mx.random.normal((B, H, D, D)) * 0.1
    mask = mx.arange(T)[None, :] < mx.array([[T], [T - 37]])

    def loss(update, q, k, v, a, b, state, mask):
        y, last = update(q, k, v, a, b, A_log, dt_bias, state, mask, use_kernel=False)
        # Masked tokens' outputs are not trained on: the loss leaves them out.
        kept = mx.where(mask[..., None, None], y, 0.0) if mask is not None else y
        return (kept * mx.cos(kept)).sum() + (last * last).sum()

    def reference(*args, **kwargs):
        return _kernel_update(*args, **kwargs)

    ok = True
    for masked in (None, mask):
        args = (q, k, v, a, b, state, masked)
        y1, s1 = reference(q, k, v, a, b, A_log, dt_bias, state, masked, use_kernel=False)
        y2, s2 = gated_delta_update(q, k, v, a, b, A_log, dt_bias, state, masked, use_kernel=False)
        if masked is not None:
            y1 = mx.where(masked[..., None, None], y1, 0.0)
            y2 = mx.where(masked[..., None, None], y2, 0.0)
        grads1 = mx.grad(lambda *x: loss(reference, *x), argnums=(0, 1, 2, 3, 4, 5))(*args)
        grads2 = mx.grad(lambda *x: loss(gated_delta_update, *x), argnums=(0, 1, 2, 3, 4, 5))(
            *args
        )
        pairs = [("output", y1, y2), ("state", s1, s2)] + [
            (f"grad {name}", g1, g2)
            for name, g1, g2 in zip(["q", "k", "v", "a", "b", "state"], grads1, grads2)
        ]
        for name, want, got in pairs:
            scale = mx.abs(want).max().item() + 1e-6
            error = (mx.abs(want - got).max().item()) / scale
            fine = error < tolerance
            ok = ok and fine
            label = f"{device} {'aligned' if aligned else 'random'} {'masked' if masked is not None else 'plain'}"
            print(f"{label:34} {name:12} relative error {error:.2e} {'ok' if fine else 'DIFFERS'}")
    return ok


def check() -> bool:
    return all(
        [
            check_on(device, tolerance, aligned)
            for device, tolerance in ((mx.cpu, 1e-4), (mx.gpu, 1e-2))
            for aligned in (False, True)
        ]
    )


if __name__ == "__main__":
    if sys.argv[1:] == ["--check"]:
        sys.exit(0 if check() else 1)
    qwen3_5.gated_delta_update = gated_delta_update
    mlx_lm.lora.main()
