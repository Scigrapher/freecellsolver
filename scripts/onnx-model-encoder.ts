import protobuf from "protobufjs";
import {
  CARD_MODEL_RANK_LABELS,
  CARD_MODEL_SUIT_LABELS,
} from "../src/recognition/card-model-geometry";

export interface CardClassifierWeights {
  inputSize: number;
  hiddenSize: number;
  rankCount: number;
  suitCount: number;
  hiddenWeights: Float32Array;
  hiddenBias: Float32Array;
  rankWeights: Float32Array;
  rankBias: Float32Array;
  suitWeights: Float32Array;
  suitBias: Float32Array;
}

export interface CardCnnClassifierWeights {
  conv1Weights: Float32Array;
  conv1Bias: Float32Array;
  conv2Weights: Float32Array;
  conv2Bias: Float32Array;
  hiddenWeights: Float32Array;
  hiddenBias: Float32Array;
  rankWeights: Float32Array;
  rankBias: Float32Array;
  suitWeights: Float32Array;
  suitBias: Float32Array;
  rankCount: number;
  suitCount: number;
  conv1Filters: number;
  conv2Filters: number;
  hiddenSize: number;
}

const ONNX_PROTO = `
syntax = "proto2";
package onnx;

message ModelProto {
  optional int64 ir_version = 1;
  optional string producer_name = 2;
  optional string producer_version = 3;
  optional string domain = 4;
  optional int64 model_version = 5;
  optional string doc_string = 6;
  optional GraphProto graph = 7;
  repeated OperatorSetIdProto opset_import = 8;
}

message OperatorSetIdProto {
  optional string domain = 1;
  optional int64 version = 2;
}

message GraphProto {
  repeated NodeProto node = 1;
  optional string name = 2;
  repeated TensorProto initializer = 5;
  repeated ValueInfoProto input = 11;
  repeated ValueInfoProto output = 12;
}

message NodeProto {
  repeated string input = 1;
  repeated string output = 2;
  optional string name = 3;
  optional string op_type = 4;
  repeated AttributeProto attribute = 5;
  optional string domain = 7;
}

message AttributeProto {
  optional string name = 1;
  optional float f = 2;
  optional int64 i = 3;
  optional bytes s = 4;
  optional TensorProto t = 5;
  repeated float floats = 7;
  repeated int64 ints = 8;
  repeated bytes strings = 9;
  optional int32 type = 20;
}

message TensorProto {
  repeated int64 dims = 1;
  optional int32 data_type = 2;
  repeated float float_data = 4;
  repeated int32 int32_data = 5;
  repeated bytes string_data = 6;
  repeated int64 int64_data = 7;
  optional string name = 8;
  optional bytes raw_data = 9;
}

message ValueInfoProto {
  optional string name = 1;
  optional TypeProto type = 2;
}

message TypeProto {
  optional TensorTypeProto tensor_type = 1;
}

message TensorTypeProto {
  optional int32 elem_type = 1;
  optional TensorShapeProto shape = 2;
}

message TensorShapeProto {
  repeated Dimension dim = 1;
}

message Dimension {
  optional int64 dim_value = 1;
  optional string dim_param = 2;
}
`;

const ONNX_FLOAT = 1;
const ONNX_OPSET = 13;

function floatRawData(values: Float32Array): Uint8Array {
  const bytes = new Uint8Array(values.length * Float32Array.BYTES_PER_ELEMENT);
  const view = new DataView(bytes.buffer);
  for (let index = 0; index < values.length; index += 1) {
    view.setFloat32(index * Float32Array.BYTES_PER_ELEMENT, values[index], true);
  }
  return bytes;
}

function tensor(
  name: string,
  dims: number[],
  values: Float32Array,
): Record<string, unknown> {
  return {
    name,
    dims,
    dataType: ONNX_FLOAT,
    rawData: floatRawData(values),
  };
}

function valueInfo(
  name: string,
  dims: Array<number | string>,
): Record<string, unknown> {
  return {
    name,
    type: {
      tensorType: {
        elemType: ONNX_FLOAT,
        shape: {
          dim: dims.map((dim) =>
            typeof dim === "number"
              ? { dimValue: dim }
              : { dimParam: dim },
          ),
        },
      },
    },
  };
}

export function encodeCardClassifierModel(
  weights: CardClassifierWeights,
): Uint8Array {
  const root = protobuf.parse(ONNX_PROTO).root;
  const ModelProto = root.lookupType("onnx.ModelProto");
  const model = {
    irVersion: 7,
    producerName: "freecell-solver-recognition-trainer",
    producerVersion: "1",
    modelVersion: 1,
    docString:
      "Browser-local dual-head card-corner classifier for FreeCell screenshot import.",
    opsetImport: [{ domain: "", version: ONNX_OPSET }],
    graph: {
      name: "freecell_card_classifier",
      input: [
        valueInfo("card_corners", [
          "batch",
          24,
          24,
          3,
        ]),
      ],
      output: [
        valueInfo("rank_scores", ["batch", weights.rankCount]),
        valueInfo("suit_scores", ["batch", weights.suitCount]),
      ],
      initializer: [
        tensor(
          "hidden_weights",
          [weights.inputSize, weights.hiddenSize],
          weights.hiddenWeights,
        ),
        tensor("hidden_bias", [weights.hiddenSize], weights.hiddenBias),
        tensor(
          "rank_weights",
          [weights.hiddenSize, weights.rankCount],
          weights.rankWeights,
        ),
        tensor("rank_bias", [weights.rankCount], weights.rankBias),
        tensor(
          "suit_weights",
          [weights.hiddenSize, weights.suitCount],
          weights.suitWeights,
        ),
        tensor("suit_bias", [weights.suitCount], weights.suitBias),
      ],
      node: [
        {
          input: ["card_corners"],
          output: ["flat"],
          name: "flatten_corner",
          opType: "Flatten",
          attribute: [{ name: "axis", i: 1, type: 2 }],
        },
        {
          input: ["flat", "hidden_weights"],
          output: ["hidden_matmul"],
          name: "hidden_matmul",
          opType: "MatMul",
        },
        {
          input: ["hidden_matmul", "hidden_bias"],
          output: ["hidden_pre"],
          name: "hidden_bias_add",
          opType: "Add",
        },
        {
          input: ["hidden_pre"],
          output: ["hidden"],
          name: "hidden_relu",
          opType: "Relu",
        },
        {
          input: ["hidden", "rank_weights"],
          output: ["rank_matmul"],
          name: "rank_matmul",
          opType: "MatMul",
        },
        {
          input: ["rank_matmul", "rank_bias"],
          output: ["rank_logits"],
          name: "rank_bias_add",
          opType: "Add",
        },
        {
          input: ["rank_logits"],
          output: ["rank_scores"],
          name: "rank_softmax",
          opType: "Softmax",
          attribute: [{ name: "axis", i: 1, type: 2 }],
        },
        {
          input: ["hidden", "suit_weights"],
          output: ["suit_matmul"],
          name: "suit_matmul",
          opType: "MatMul",
        },
        {
          input: ["suit_matmul", "suit_bias"],
          output: ["suit_logits"],
          name: "suit_bias_add",
          opType: "Add",
        },
        {
          input: ["suit_logits"],
          output: ["suit_scores"],
          name: "suit_softmax",
          opType: "Softmax",
          attribute: [{ name: "axis", i: 1, type: 2 }],
        },
      ],
    },
  };
  const validationError = ModelProto.verify(model);
  if (validationError) {
    throw new Error(`Invalid ONNX model payload: ${validationError}`);
  }
  return ModelProto.encode(ModelProto.create(model)).finish();
}

export function encodeCardCnnClassifierModel(
  weights: CardCnnClassifierWeights,
  debug = false,
): Uint8Array {
  const root = protobuf.parse(ONNX_PROTO).root;
  const ModelProto = root.lookupType("onnx.ModelProto");
  const model = {
    irVersion: 7,
    producerName: "freecell-solver-recognition-trainer",
    producerVersion: "2",
    modelVersion: 2,
    docString:
      "Browser-local dual-head convolutional card-corner classifier for FreeCell screenshot import.",
    opsetImport: [{ domain: "", version: ONNX_OPSET }],
    graph: {
      name: "freecell_card_cnn_classifier",
      input: [
        valueInfo("card_corners", [
          "batch",
          3,
          24,
          24,
        ]),
      ],
      output: [
        valueInfo("rank_scores", ["batch", weights.rankCount]),
        valueInfo("suit_scores", ["batch", weights.suitCount]),
        ...(debug
          ? [
              valueInfo("pool1", [
                "batch",
                weights.conv1Filters,
                12,
                12,
              ]),
              valueInfo("pool2", [
                "batch",
                weights.conv2Filters,
                6,
                6,
              ]),
              valueInfo("flat", [
                "batch",
                weights.conv2Filters * 6 * 6,
              ]),
              valueInfo("hidden", ["batch", weights.hiddenSize]),
            ]
          : []),
      ],
      initializer: [
        tensor(
          "conv1_weights",
          [weights.conv1Filters, 3, 3, 3],
          weights.conv1Weights,
        ),
        tensor("conv1_bias", [weights.conv1Filters], weights.conv1Bias),
        tensor(
          "conv2_weights",
          [weights.conv2Filters, weights.conv1Filters, 3, 3],
          weights.conv2Weights,
        ),
        tensor(
          "conv2_bias",
          [weights.conv2Filters],
          weights.conv2Bias,
        ),
        tensor(
          "hidden_weights",
          [weights.conv2Filters * 6 * 6, weights.hiddenSize],
          weights.hiddenWeights,
        ),
        tensor(
          "hidden_bias",
          [weights.hiddenSize],
          weights.hiddenBias,
        ),
        tensor(
          "rank_weights",
          [weights.hiddenSize, weights.rankCount],
          weights.rankWeights,
        ),
        tensor("rank_bias", [weights.rankCount], weights.rankBias),
        tensor(
          "suit_weights",
          [weights.hiddenSize, weights.suitCount],
          weights.suitWeights,
        ),
        tensor("suit_bias", [weights.suitCount], weights.suitBias),
      ],
      node: [
        {
          input: ["card_corners", "conv1_weights", "conv1_bias"],
          output: ["conv1"],
          name: "conv1",
          opType: "Conv",
          attribute: [
            { name: "auto_pad", s: new Uint8Array(Buffer.from("SAME_UPPER")), type: 3 },
            {
              name: "kernel_shape",
              ints: [3, 3],
              type: 7,
            },
            {
              name: "strides",
              ints: [1, 1],
              type: 7,
            },
          ],
        },
        {
          input: ["conv1"],
          output: ["conv1_relu"],
          name: "conv1_relu",
          opType: "Relu",
        },
        {
          input: ["conv1_relu"],
          output: ["pool1"],
          name: "pool1",
          opType: "MaxPool",
          attribute: [
            {
              name: "kernel_shape",
              ints: [2, 2],
              type: 7,
            },
            {
              name: "strides",
              ints: [2, 2],
              type: 7,
            },
          ],
        },
        {
          input: ["pool1", "conv2_weights", "conv2_bias"],
          output: ["conv2"],
          name: "conv2",
          opType: "Conv",
          attribute: [
            { name: "auto_pad", s: new Uint8Array(Buffer.from("SAME_UPPER")), type: 3 },
            {
              name: "kernel_shape",
              ints: [3, 3],
              type: 7,
            },
            {
              name: "strides",
              ints: [1, 1],
              type: 7,
            },
          ],
        },
        {
          input: ["conv2"],
          output: ["conv2_relu"],
          name: "conv2_relu",
          opType: "Relu",
        },
        {
          input: ["conv2_relu"],
          output: ["pool2"],
          name: "pool2",
          opType: "MaxPool",
          attribute: [
            {
              name: "kernel_shape",
              ints: [2, 2],
              type: 7,
            },
            {
              name: "strides",
              ints: [2, 2],
              type: 7,
            },
          ],
        },
        {
          input: ["pool2"],
          output: ["flat"],
          name: "flatten",
          opType: "Flatten",
          attribute: [{ name: "axis", i: 1, type: 2 }],
        },
        {
          input: ["flat", "hidden_weights"],
          output: ["hidden_matmul"],
          name: "hidden_matmul",
          opType: "MatMul",
        },
        {
          input: ["hidden_matmul", "hidden_bias"],
          output: ["hidden_relu"],
          name: "hidden_bias_add",
          opType: "Add",
        },
        {
          input: ["hidden_relu"],
          output: ["hidden"],
          name: "hidden_relu",
          opType: "Relu",
        },
        {
          input: ["hidden", "rank_weights"],
          output: ["rank_matmul"],
          name: "rank_matmul",
          opType: "MatMul",
        },
        {
          input: ["rank_matmul", "rank_bias"],
          output: ["rank_logits"],
          name: "rank_bias_add",
          opType: "Add",
        },
        {
          input: ["rank_logits"],
          output: ["rank_scores"],
          name: "rank_softmax",
          opType: "Softmax",
          attribute: [{ name: "axis", i: 1, type: 2 }],
        },
        {
          input: ["hidden", "suit_weights"],
          output: ["suit_matmul"],
          name: "suit_matmul",
          opType: "MatMul",
        },
        {
          input: ["suit_matmul", "suit_bias"],
          output: ["suit_logits"],
          name: "suit_bias_add",
          opType: "Add",
        },
        {
          input: ["suit_logits"],
          output: ["suit_scores"],
          name: "suit_softmax",
          opType: "Softmax",
          attribute: [{ name: "axis", i: 1, type: 2 }],
        },
      ],
    },
  };
  const validationError = ModelProto.verify(model);
  if (validationError) {
    throw new Error(`Invalid ONNX CNN model payload: ${validationError}`);
  }
  return ModelProto.encode(ModelProto.create(model)).finish();
}

function floatTensorValues(value: unknown): Float32Array {
  const tensor = value as { rawData?: Uint8Array };
  if (!tensor.rawData) {
    throw new Error("Expected a raw float32 ONNX initializer.");
  }
  const view = new DataView(
    tensor.rawData.buffer,
    tensor.rawData.byteOffset,
    tensor.rawData.byteLength,
  );
  const values = new Float32Array(tensor.rawData.byteLength / 4);
  for (let index = 0; index < values.length; index += 1) {
    values[index] = view.getFloat32(index * 4, true);
  }
  return values;
}

export function decodeCardCnnClassifierModel(
  bytes: Uint8Array,
): CardCnnClassifierWeights {
  const root = protobuf.parse(ONNX_PROTO).root;
  const ModelProto = root.lookupType("onnx.ModelProto");
  const decoded = ModelProto.toObject(ModelProto.decode(bytes), {
    bytes: Uint8Array,
  }) as {
    graph?: { initializer?: Array<{ name?: string }> };
  };
  const initializers = new Map(
    (decoded.graph?.initializer ?? []).map((initializer) => [
      initializer.name,
      initializer,
    ]),
  );
  const required = (name: string): Float32Array => {
    const value = initializers.get(name);
    if (!value) {
      throw new Error(`Missing ONNX initializer ${name}.`);
    }
    return floatTensorValues(value);
  };
  return {
    conv1Weights: required("conv1_weights"),
    conv1Bias: required("conv1_bias"),
    conv2Weights: required("conv2_weights"),
    conv2Bias: required("conv2_bias"),
    hiddenWeights: required("hidden_weights"),
    hiddenBias: required("hidden_bias"),
    rankWeights: required("rank_weights"),
    rankBias: required("rank_bias"),
    suitWeights: required("suit_weights"),
    suitBias: required("suit_bias"),
    rankCount: CARD_MODEL_RANK_LABELS.length,
    suitCount: CARD_MODEL_SUIT_LABELS.length,
    conv1Filters: required("conv1_bias").length,
    conv2Filters: required("conv2_bias").length,
    hiddenSize: required("hidden_bias").length,
  };
}
