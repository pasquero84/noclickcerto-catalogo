// OCR com o Vision do macOS: imprime JSON [{texto, x, y, w, h}] (0..1, origem no canto de CIMA à esquerda).
// Usado por foto-fornecedor.mjs para achar a logomarca do fornecedor na foto (07/12/2026).
import Foundation
import Vision
import AppKit

let path = CommandLine.arguments[1]
guard let img = NSImage(contentsOfFile: path),
      let cg = img.cgImage(forProposedRect: nil, context: nil, hints: nil) else { print("[]"); exit(0) }
let req = VNRecognizeTextRequest()
req.recognitionLevel = .accurate
req.usesLanguageCorrection = false
try? VNImageRequestHandler(cgImage: cg, options: [:]).perform([req])
var out: [[String: Any]] = []
for o in req.results ?? [] {
  guard let t = o.topCandidates(1).first else { continue }
  let b = o.boundingBox
  out.append(["texto": t.string, "x": b.minX, "y": 1 - b.maxY, "w": b.width, "h": b.height])
}
let data = try! JSONSerialization.data(withJSONObject: out)
print(String(data: data, encoding: .utf8)!)
