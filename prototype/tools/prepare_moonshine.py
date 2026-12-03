"""Join the published frontend graph and constants for the WASM 0.1.6 loader.

The newer Spanish assets split constant weights from the frontend. The npm WASM
loader accepts frontend.ort, so repack the exact graph/weights without training,
quantizing or changing its operations. Check numerical equivalence before use.
No ONNX development package is needed; the small protobuf writer covers only
the fields actually present in this specific frontend and rejects other types.
"""
import pathlib
import struct
import sys

import numpy as np
import onnxruntime as ort

ROOT = pathlib.Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / '.voice-runtime'))
sys.path.insert(0, str(pathlib.Path(ort.__file__).parent / 'tools/ort_format_model'))
from ort_flatbuffers_py.fbs.InferenceSession import InferenceSession


def varint(value):
    value = int(value) & ((1 << 64) - 1)
    out = bytearray()
    while value > 127:
        out.append((value & 127) | 128)
        value >>= 7
    out.append(value)
    return bytes(out)


def integer(field, value):
    return varint(field << 3) + varint(value)


def message(field, value):
    if isinstance(value, str):
        value = value.encode('utf-8')
    value = value or b''
    return varint(field << 3 | 2) + varint(len(value)) + value


def tensor(name, shape, dtype, raw):
    return message(1, b''.join(varint(d) for d in shape)) + integer(2, dtype) + message(8, name) + message(9, raw)


DTYPES = {'tensor(float)': 1, 'tensor(int64)': 7, 'tensor(int32)': 6, 'tensor(bool)': 9}


def value_info(info):
    dimensions = b''.join(message(1, integer(1, d) if isinstance(d, int) and d >= 0 else message(2, d or 'dynamic')) for d in info.shape)
    type_proto = message(1, integer(1, DTYPES[info.type]) + message(2, dimensions))
    return message(1, info.name) + message(2, type_proto)


def build():
    folder = ROOT / 'public/models/moonshine-es'
    weights_session = ort.InferenceSession(str(folder / 'frontend.weights.ort'), providers=['CPUExecutionProvider'])
    weights = dict(zip((o.name for o in weights_session.get_outputs()), weights_session.run(None, {})))
    original = ort.InferenceSession(str(folder / 'frontend.model.ort'), providers=['CPUExecutionProvider'])
    source = InferenceSession.GetRootAsInferenceSession((folder / 'frontend.model.ort').read_bytes(), 0)
    model, graph = source.Model(), source.Model().Graph()
    nodes = []
    for i in range(graph.NodesLength()):
        node = graph.Nodes(i)
        encoded = b''.join(message(1, node.Inputs(j)) for j in range(node.InputsLength()))
        encoded += b''.join(message(2, node.Outputs(j)) for j in range(node.OutputsLength()))
        encoded += message(3, node.Name()) + message(4, node.OpType()) + message(7, node.Domain())
        for j in range(node.AttributesLength()):
            attr = node.Attributes(j)
            item = message(1, attr.Name()) + integer(20, attr.Type())
            if attr.Type() == 1:
                item += varint(2 << 3 | 5) + struct.pack('<f', attr.F())
            elif attr.Type() == 2:
                item += integer(3, attr.I())
            elif attr.Type() == 3:
                item += message(4, attr.S())
            elif attr.Type() == 7:
                item += message(8, b''.join(varint(attr.Ints(k)) for k in range(attr.IntsLength())))
            else:
                raise ValueError('Unsupported frontend attribute; refusing to alter the graph.')
            encoded += message(5, item)
        nodes.append(message(1, encoded))
    initializers = []
    for i in range(graph.InitializersLength()):
        value = graph.Initializers(i)
        raw = value.RawDataAsNumpy().tobytes() if value.RawDataLength() else b''
        initializers.append(message(5, tensor(value.Name(), [value.Dims(j) for j in range(value.DimsLength())], value.DataType(), raw)))
    initializers.extend(message(5, tensor(name, value.shape, 1, value.astype('<f4').tobytes())) for name, value in weights.items())
    inputs = [info for info in original.get_inputs() if info.name not in weights]
    graph_proto = b''.join(nodes) + message(2, 'moonshine-spanish-frontend') + b''.join(initializers)
    graph_proto += b''.join(message(11, value_info(info)) for info in inputs)
    graph_proto += b''.join(message(12, value_info(info)) for info in original.get_outputs())
    model_proto = integer(1, 8) + message(2, 'ARIA compatibility packer') + message(7, graph_proto)
    for i in range(model.OpsetImportLength()):
        entry = model.OpsetImport(i)
        model_proto += message(8, message(1, entry.Domain()) + integer(2, entry.Version()))
    options = ort.SessionOptions()
    options.graph_optimization_level = ort.GraphOptimizationLevel.ORT_DISABLE_ALL
    options.optimized_model_filepath = str(folder / 'frontend.ort')
    options.add_session_config_entry('session.save_model_format', 'ORT')
    combined = ort.InferenceSession(model_proto, sess_options=options, providers=['CPUExecutionProvider'])
    rng = np.random.default_rng(11)
    for length in (1600, 3200):
        feed = {'audio_chunk': rng.normal(0, .05, (1, length)).astype(np.float32), 'sample_buffer': np.zeros((1, 79), np.float32), 'sample_len': np.zeros(1, np.int64), 'conv1_buffer': np.zeros((1, 320, 4), np.float32), 'conv2_buffer': np.zeros((1, 640, 4), np.float32), 'frame_count': np.zeros(1, np.int64)}
        expected = original.run(None, {**feed, **weights})
        actual = combined.run(None, feed)
        for a, b in zip(expected, actual):
            np.testing.assert_allclose(a, b, rtol=1e-5, atol=1e-6)
    print('Frontend integrado y equivalencia numérica comprobada:', (folder / 'frontend.ort').stat().st_size, 'bytes')


if __name__ == '__main__':
    build()
