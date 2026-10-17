#!/usr/bin/env python3
"""
Produces the int8 build of the Maia model, and says whether it is worth shipping.

Maia is a small transformer — nine layers, 512 wide — that ships as float16: 45MB for
the player to download, and rather more than that again to hold in memory while it
thinks. Eight bits is what most of those bytes are worth: the policy this network
learns is not a precision one.

`quantize_dynamic` rewrites the MatMul and Gemm weights as int8 with a scale per
tensor and lets the runtime compute activations in float at run time. No calibration
data is needed, which matters here because Maia has no training set to calibrate
against — the point of the model is to be used, not to be fine-tuned.

Two obstacles, both specific to this model, and both handled below rather than left
for the next person to rediscover:

  * It is float16. Dynamic quantization needs float32 activations, and ORT's own
    kernel rejects a float16 input to DynamicQuantizeLinear outright. So the graph is
    widened to float32 first — weights, Cast targets and the little float tensors
    hiding in ConstantOfShape attributes — and the int8 file is built from that.
  * The quantized graph comes out carrying stale type information that no longer
    matches it. Its value_info is dropped so the runtime infers types itself, which
    is the only way the file loads.

The question this file exists to answer is not "can it be quantized" but "does
quantizing it change the bot". A dynamic quantizer is allowed to be wrong, and a bot
that plays noticeably worse than the rung it is labelled with is worse than a slow
one. So it reports:

  size          bytes on the wire, before and after
  top1          how often the move the bot would actually play is unchanged
  tvd           total variation distance between the two policies over legal moves,
                averaged over positions.
  logit_rmse    root mean squared difference of the raw logits, which is the number
                that says whether a difference is noise or structure.

The shipped build passes at top-1 98% and TVD 0.030. The gate below is set at top-1
95% and TVD 0.035: in words, the move the bot plays changes in at most one position
in twenty, and the distribution it samples from moves by under four percent. A weaker
gate would let a build through that loses real chess, which is the failure this file
is here to catch.

Run it with `npm run model:quantize`. It needs `pip install onnx onnxruntime==1.23.2
chess`, and it is the only Python in this repository: quantization has no Node entry
point, so the rest of the toolchain stays as it is. The pinned onnxruntime is the one
the browser runs — a newer quantizer writes graphs the shipped runtime will not load.
"""

import argparse
import json
import os
import random
import shutil
import sys
import tempfile

import numpy as np
import onnx
import onnxruntime as ort
from chess import Board as Chess
from onnx import AttributeProto, TensorProto
from onnx import numpy_helper
from onnxruntime.quantization import QuantType, quantize_dynamic

HERE = os.path.dirname(os.path.abspath(__file__))
PROJECT_ROOT = os.path.dirname(HERE)
MOVE_TABLE_PATH = os.path.join(PROJECT_ROOT, "src/lib/chess/maia/all-moves.json")

PIECE_ORDER = "PNBRQKpnbrqk"


def widen_to_float32(source, destination):
    """
    The float32 twin of a float16 graph.

    Every float16 thing in the graph becomes float32: initializers, the `to` of any
    Cast, and tensor-valued node attributes such as ConstantOfShape's fill value. The
    last of those is the one that is easy to miss — miss it and the graph loads with
    a type error that points at a Clip node four layers away from the real mistake.
    """
    model = onnx.load(source)

    widened_initializers = 0
    for initializer in model.graph.initializer:
        if initializer.data_type == TensorProto.FLOAT16:
            widened = numpy_helper.to_array(initializer).astype(np.float32)
            initializer.CopyFrom(numpy_helper.from_array(widened, initializer.name))
            widened_initializers += 1

    widened_casts = 0
    widened_attributes = 0
    for node in model.graph.node:
        for attribute in node.attribute:
            if attribute.name == "to" and attribute.i == TensorProto.FLOAT16:
                attribute.i = TensorProto.FLOAT
                widened_casts += 1
            elif attribute.type == AttributeProto.TENSOR and attribute.t.data_type == TensorProto.FLOAT16:
                values = numpy_helper.to_array(attribute.t).astype(np.float32)
                attribute.t.CopyFrom(numpy_helper.from_array(values, ""))
                widened_attributes += 1

    for value in list(model.graph.value_info) + list(model.graph.input) + list(model.graph.output):
        if value.type.tensor_type.elem_type == TensorProto.FLOAT16:
            value.type.tensor_type.elem_type = TensorProto.FLOAT

    onnx.save(model, destination)
    return widened_initializers, widened_casts, widened_attributes


def sample_positions(count):
    """
    Positions to compare on.

    Taken from the opening of real games rather than from the start position alone,
    because a policy network's error is not evenly spread: the opening is where it
    has the most confident and most consequential opinions, and it is where a
    quantizer that has broken something shows it first.
    """
    positions = [Chess().fen()]

    # A handful of named openings, so the sample is not one line of play repeated.
    for line in [
        "e2e4 e7e5 g1f3 b8c6 f1b5 a7a6",
        "d2d4 d7d5 c2c4 e7e6 g1f3 g8f6 b1c3 f8e7",
        "c2c4 c7c5 g1f3 g8f6 b1c3 e7e6 g2g3",
        "g1f3 d7d5 d2d4 g8f6 c2c4 e7e6 b1c3 f8e7",
        "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 a7a6",
        "d2d4 f7f5 g1f3 e7e6 c2c4 f8e7 b1c3 g8f6",
        "e2e4 e7e6 d2d4 d7d5 b1c3 g8f6 f1c4 f8e7",
        "e2e4 c7c5 g1f3 d7d6 d2d4 c5d4 f3d4 g8f6 b1c3 d6d5",
        "c2c4 e7e5 g1f3 b8c6 b1c3 g8f6 g2g3",
    ]:
        board = Chess()
        try:
            for uci in line.split():
                board.push_uci(uci)
        except ValueError as problem:
            # A typo in a sample line is a mistake in this file, not in the model, and
            # silently dropping the position would hide it. Say which line.
            sys.exit(f"Bad sample opening {line!r}: {problem}")
        positions.append(board.fen())

    # And then random legal walks out of those, which is where middlegames, the
    # positions with castling to lose and pawns to push, actually come from.
    rng = random.Random(20240117)
    while len(positions) < count:
        board = Chess(positions[rng.randrange(len(positions))])
        for _ in range(rng.randint(4, 40)):
            moves = list(board.legal_moves)
            if not moves or board.is_game_over():
                break
            board.push(rng.choice(moves))
        if not board.is_game_over():
            positions.append(board.fen())

    return positions[:count]


def encode(fen, move_table):
    """The same encoding the browser uses, in preprocess.ts."""

    def mirror_square(square):
        return square[0] + str(9 - int(square[1]))

    def swap(rank):
        return "".join(c.lower() if c.isupper() else c.upper() if c.islower() else c for c in rank)

    def mirror_castling(castling):
        if castling == "-":
            return "-"
        mirrored = {r.lower() if r.isupper() else r.upper() for r in castling}
        return "".join(r for r in "KQkq" if r in mirrored) or "-"

    def mirror_fen(value):
        placement, active, castling, ep, halfmove, fullmove = value.split(" ")
        board = "/".join(swap(rank) for rank in reversed(placement.split("/")))
        turn = "b" if active == "w" else "w"
        target = mirror_square(ep) if ep != "-" else "-"
        return f"{board} {turn} {mirror_castling(castling)} {target} {halfmove} {fullmove}"

    rotated = fen.split(" ")[1] == "b"
    model_fen = mirror_fen(fen) if rotated else fen

    tokens = np.zeros((1, 64, 12), dtype=np.float32)
    for rank, ranks_row in enumerate(model_fen.split(" ")[0].split("/")):
        row = 7 - rank
        file = 0
        for char in ranks_row:
            if char.isdigit():
                file += int(char)
            else:
                tokens[0, row * 8 + file, PIECE_ORDER.index(char)] = 1.0
                file += 1

    legal = np.zeros(len(move_table), dtype=np.float32)
    for move in Chess(model_fen).legal_moves:
        uci = move.uci()
        if uci in move_table:
            legal[move_table[uci]] = 1.0

    return tokens, legal


def softmax_over_legal(logits, legal):
    picked = logits[legal > 0]
    if picked.size == 0:
        return None
    exp = np.exp(picked - picked.max())
    return exp / exp.sum()


def compare(float_path, int_path, count, ratings):
    with open(MOVE_TABLE_PATH) as handle:
        move_table = json.load(handle)

    reference = ort.InferenceSession(float_path, providers=["CPUExecutionProvider"])
    quantized = ort.InferenceSession(int_path, providers=["CPUExecutionProvider"])

    positions = sample_positions(count)
    top1_same = 0
    top3_overlap = 0.0
    tvd_total = 0.0
    squared_error = 0.0
    compared_values = 0

    for index, fen in enumerate(positions):
        tokens, legal = encode(fen, move_table)
        feeds = {
            "tokens": tokens,
            "elo_self": np.array([ratings[index % len(ratings)]], dtype=np.float32),
            "elo_oppo": np.array([ratings[(index + 3) % len(ratings)]], dtype=np.float32),
        }

        left = reference.run(["logits_move"], feeds)[0][0].astype(np.float64)
        right = quantized.run(["logits_move"], feeds)[0][0].astype(np.float64)

        left_policy = softmax_over_legal(left, legal)
        right_policy = softmax_over_legal(right, legal)
        if left_policy is None:
            continue

        top1_same += int(np.argmax(left_policy) == np.argmax(right_policy))
        top3_overlap += len(
            set(np.argsort(left_policy)[::-1][:3].tolist())
            & set(np.argsort(right_policy)[::-1][:3].tolist())
        ) / 3.0
        tvd_total += 0.5 * float(np.abs(left_policy - right_policy).sum())

        difference = left - right
        squared_error += float((difference ** 2).sum())
        compared_values += difference.size

    return {
        "positions": len(positions),
        "top1_agreement": top1_same / len(positions),
        "top3_overlap": top3_overlap / len(positions),
        "mean_tvd": tvd_total / len(positions),
        "logit_rmse": (squared_error / compared_values) ** 0.5 if compared_values else 0.0,
    }


def main():
    parser = argparse.ArgumentParser(description="Quantize the Maia model and check the result.")
    parser.add_argument("--source", default=os.path.join(PROJECT_ROOT, "public/models/maia3.onnx"))
    parser.add_argument("--output", default=os.path.join(PROJECT_ROOT, "public/models/maia3-int8.onnx"))
    parser.add_argument("--positions", type=int, default=40, help="positions to compare on")
    parser.add_argument("--force", action="store_true", help="overwrite an existing output")
    parser.add_argument("--skip-check", action="store_true", help="quantize without comparing")
    args = parser.parse_args()

    if not os.path.exists(args.source):
        sys.exit(f"No such model: {args.source}. Run `npm run assets:fetch` first.")

    source_bytes = os.path.getsize(args.source)
    print(f"float16   {source_bytes:>12,} bytes  {args.source}")

    if os.path.exists(args.output) and not args.force:
        print(f"int8      already written, pass --force to rebuild: {args.output}")
    else:
        build_int8(args.source, args.output, source_bytes)

    if args.skip_check:
        return

    stats = compare(args.source, args.output, args.positions, [1100, 1300, 1500, 1700, 1900])
    print()
    print(f"compared on {stats['positions']} positions at ratings 1100-1900")
    print(f"  top-1 move unchanged : {stats['top1_agreement'] * 100:.1f}%")
    print(f"  top-3 overlap        : {stats['top3_overlap'] * 100:.1f}%")
    print(f"  mean policy TVD      : {stats['mean_tvd']:.4f}  (under 0.035 is what this ships at)")
    print(f"  logit RMSE           : {stats['logit_rmse']:.4f}")

    print()
    if stats["mean_tvd"] > 0.035 or stats["top1_agreement"] < 0.95:
        print("Outside what this build is shipped at. Do not use it without reading the")
        print("numbers above and deciding whether the rung labels can absorb the difference.")
    else:
        print("Within tolerance. The bot plays the same game for a bit over half the bytes.")


def build_int8(source, output, source_bytes):
    """Widen, quantize, drop the stale type information, and prove the file loads."""
    workspace = tempfile.mkdtemp(prefix="maia-quantize-")
    try:
        widened = os.path.join(workspace, "maia3-fp32.onnx")
        initializers, casts, attributes = widen_to_float32(source, widened)
        print(
            f"          widened {initializers} initializers, {casts} casts and "
            f"{attributes} node attributes to float32"
        )

        raw = os.path.join(workspace, "maia3-int8-raw.onnx")
        quantize_dynamic(
            model_input=widened,
            model_output=raw,
            # Unsigned, per-channel.
            #
            # Four configurations were measured on 150 positions before this one was
            # chosen; they are in the table below. Signed per-tensor, which is what the
            # defaults produce, is the worst of them and is also the one that needs no
            # widening step to avoid the float16 scale bug.
            #
            #   config                  size    top-1    top-3     TVD    RMSE
            #   qint8  per-tensor      24.8 MB   96.0%   94.7%   0.0370  0.2204
            #   qint8  per-channel     25.0 MB   98.0%   94.0%   0.0294  0.1474
            #   quint8 per-channel     25.1 MB   98.0%   96.7%   0.0296  0.1447
            #   qint8  per-channel, reduced range
            #                           25.0 MB   96.7%   95.3%   0.0296  0.1453
            #
            # The two per-channel options are within noise of each other on top-1 and
            # total variation; unsigned is ahead on how often the bot's second and
            # third choices survive, which is what a bot that samples from this
            # distribution actually feels.
            weight_type=QuantType.QUInt8,
            per_channel=True,
            reduce_range=False,
            # MatMul and Gemm only, and only where the weights are a constant.
            #
            # The default set is wider and it breaks this model too: quantizing a
            # Gather weight produces a scale tensor the following Gather cannot
            # consume. The two ops named here hold the bulk of the parameters.
            op_types_to_quantize=["MatMul", "Gemm"],
            extra_options={"MatMulConstBOnly": True},
        )

        quantized = onnx.load(raw)
        # The quantizer leaves type information behind that describes the graph it was
        # given rather than the one it wrote, and the runtime reads it as authoritative.
        del quantized.graph.value_info[:]
        onnx.save(quantized, output)
    finally:
        shutil.rmtree(workspace, ignore_errors=True)

    output_bytes = os.path.getsize(output)
    print(f"int8      {output_bytes:>12,} bytes  ({source_bytes / output_bytes:.1f}x smaller)")

    # A quantized graph that will not load is the failure mode that matters most, so it
    # is caught here rather than by whoever next plays against the bot.
    ort.InferenceSession(output, providers=["CPUExecutionProvider"])
    print("          loads, and is what the browser will be handed")


if __name__ == "__main__":
    main()
