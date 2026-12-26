func check(_ condition: Bool, _ message: String) { if !condition { fatalError(message) } }
let rate = 48000.0
let analyzer = try StereoSpectrumAnalyzer(sampleRate: rate)
for chunk in 0..<20 {
 let l = (0..<2400).map { Float(0.5 * sin(2 * Double.pi * 440 * Double(chunk*2400+$0)/rate)) }
 let r = (0..<2400).map { Float(0.25 * sin(2 * Double.pi * 4000 * Double(chunk*2400+$0)/rate)) }
 analyzer.append(left:l,right:r)
}
let data = analyzer.finish()
check(data.levels.count == 2 && data.levels[0].count == 50, "frame count")
for ch in 0..<2 {
 let band = data.levels[ch][10].enumerated().max(by: {$0.element < $1.element})!.offset
 let frequency = data.frequencies[band]
 let expected = ch == 0 ? 440.0 : 4000.0
 check(abs(log2(frequency/expected)) < 0.2, "wrong channel or frequency")
 let db = Double(data.levels[ch][10][band])/255*90-90
 check(abs(db - (ch == 0 ? -6.02 : -12.04)) < 4, "incorrect amplitude")
}
let silence = try StereoSpectrumAnalyzer(sampleRate: 44100)
silence.append(left: Array(repeating:0,count:4410), right:Array(repeating:0,count:4410))
check(silence.finish().levels.flatMap {$0}.flatMap {$0}.allSatisfy {$0 == 0}, "silence must be zero")
let short = try StereoSpectrumAnalyzer(sampleRate:192000)
short.append(left:[1],right:[0])
check(short.finish().levels[0].count == 1, "short/high rate file")
print("PASS: stereo frequency separation, absolute level, frame timing, silence, short/high-rate audio")

let burst = try StereoSpectrumAnalyzer(sampleRate: 48000)
let burstSamples = (0..<48000).map { i in i < 24000 ? Float(0) : Float(0.5 * sin(2 * Double.pi * 1000 * Double(i) / 48000)) }
burst.append(left: burstSamples, right: burstSamples)
let burstData = burst.finish()
check(abs(burstData.windowDuration - 2048.0 / 48000) < 1e-10, "window duration metadata")
for (i, bands) in burstData.levels[0].enumerated() {
 let availableAt = Double(i) * burstData.interval + burstData.windowDuration / 2
 if availableAt <= 0.5 { check(bands.allSatisfy {$0 == 0}, "spectrum anticipates burst") }
}
check(burstData.levels[0][30].max()! > 0, "burst absent after onset")
print("PASS: transient waits for the end of its FFT window")

for testRate in [8000.0, 16000, 44100, 48000, 96000, 192000] {
 let testAnalyzer = try StereoSpectrumAnalyzer(sampleRate: testRate)
 let testCount = Int(testRate / 5)
 let samples = (0..<testCount).map { Float(0.5 * sin(2 * Double.pi * 440 * Double($0) / testRate)) }
 testAnalyzer.append(left:samples,right:Array(repeating:0,count:testCount))
 let result = testAnalyzer.finish()
 check(result.windowDuration <= 0.065, "window latency scales incorrectly at \(testRate)")
 check(result.interval <= 0.021, "update cadence too slow")
 check(result.frequencies.count == 32 && result.frequencies.last! <= testRate/2, "invalid bands above Nyquist")
 check(result.levels[1].flatMap {$0}.allSatisfy {$0 == 0}, "channel leakage")
 let band = result.levels[0][5].enumerated().max(by: {$0.element < $1.element})!.offset
 check(abs(log2(result.frequencies[band]/440)) < 0.25, "sample rate changes detected pitch")
}
print("PASS: 8kHz–192kHz windows <=65ms, cadence 20ms, no invented high frequencies")

// Cover a seek into the final partial page and the existing offline cache format.
do {
    let left = (0..<1600).map { [UInt8($0 % 251)] }
    let right = (0..<1600).map { [UInt8($0 % 127)] }
    let full = AudioSpectrumData(interval: 0.02, windowDuration: 0.04, duration: 32,
                                 frequencies: [440], levels: [left, right])
    let migrated = try JSONDecoder().decode(AudioSpectrumData.self, from: JSONEncoder().encode(full))
    let packed = PackedSpectrum(migrated)
    let disk = try PropertyListEncoder().encode(packed)
    let restored = try PropertyListDecoder().decode(PackedSpectrum.self, from: disk)
    check(restored.valid, "valid packed cache")
    #if os(macOS)
    let complete = restored.window(15.02, osMajor: 13)
    check(complete["startFrame"] == nil && complete["frameCount"] as? Int == left.count, "complete track for macOS 13")
    for (channel, rows) in [left,right].enumerated() {
        let encoded = (complete["packed"] as! [String])[channel]
        check(Data(base64Encoded: encoded) == Data(rows.flatMap { $0 }), "all FFT frames preserved")
    }
    #endif
    for (time, start) in [(0.0, 0), (15.02, 750), (31.0, 1500), (1.0, 0)] {
        let window = restored.window(time, osMajor: 14)
        check(window["startFrame"] as? Int == start, "global frame offset")
        let payload = window["packed"] as! [String]
        for (channel, rows) in [left,right].enumerated() {
            check(Data(base64Encoded: payload[channel]) == Data(rows[start..<min(start+750,1600)].flatMap { $0 }), "lossless window")
        }
    }
}
