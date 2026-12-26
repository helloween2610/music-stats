import AppKit

guard CommandLine.arguments.count == 3 else {
  fputs("Usage: round-macos-icon.swift <input> <output>\n", stderr)
  exit(2)
}

let inputURL = URL(fileURLWithPath: CommandLine.arguments[1])
let outputURL = URL(fileURLWithPath: CommandLine.arguments[2])
guard let source = NSImage(contentsOf: inputURL) else {
  fputs("Cannot read source icon.\n", stderr)
  exit(3)
}

let canvasSize = NSSize(width: 1024, height: 1024)
// macOS does not mask custom .icns artwork for us. Keep a visible transparent
// keyline around the tile so the app icon reads as a rounded macOS icon rather
// than an edge-to-edge black square in Dock, Launchpad and the app switcher.
let inset: CGFloat = 96
let iconRect = NSRect(
  x: inset,
  y: inset,
  width: canvasSize.width - inset * 2,
  height: canvasSize.height - inset * 2
)
let destination = NSImage(size: canvasSize)
destination.lockFocus()
NSGraphicsContext.current?.imageInterpolation = .high
NSBezierPath(roundedRect: iconRect, xRadius: 205, yRadius: 205).addClip()
source.draw(
  in: iconRect,
  from: NSRect(origin: .zero, size: source.size),
  operation: .copy,
  fraction: 1
)
destination.unlockFocus()

guard
  let tiff = destination.tiffRepresentation,
  let bitmap = NSBitmapImageRep(data: tiff),
  let png = bitmap.representation(using: .png, properties: [:])
else {
  fputs("Cannot render rounded icon.\n", stderr)
  exit(4)
}

try png.write(to: outputURL, options: .atomic)
