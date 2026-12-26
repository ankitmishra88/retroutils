# Background segmentation

`isnet-q8.onnx` contains the IS-Net general-use weights from [Xuebin Qin et al., Highly Accurate Dichotomous Image Segmentation, ECCV 2022](https://github.com/xuebinqin/DIS). The ONNX export was dynamically quantized to unsigned 8-bit weights by [SacredNoir](https://huggingface.co/SacredNoir/isnet-general-use-onnx/tree/ff56cb825ee2637d4726f8a739fb7bf1bf4bea04). The file is redistributed unchanged under Apache 2.0. See IS-Net-LICENSE.txt.

Source file `isnet-general-use-q8.onnx` has SHA-256 `feed6f32a5e707ca7e939576b2d891b23fb9eb4114749657a5efc64e8651e43a`.

[ONNX Runtime Web](https://github.com/microsoft/onnxruntime) runs the model under the MIT license. See ONNX-Runtime-LICENSE.txt.
