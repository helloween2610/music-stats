struct TestMeter: Codable, Equatable { let value: Int }
let base = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
try FileManager.default.createDirectory(at: base, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(at: base) }
let suite = "stats-meter-test-" + UUID().uuidString
let defaults = UserDefaults(suiteName: suite)!
defer { defaults.removePersistentDomain(forName: suite) }
let legacy = Dictionary(uniqueKeysWithValues: (0..<8).map { ("song\($0)", TestMeter(value: $0)) })
let original = try JSONEncoder().encode(legacy)
defaults.set(original, forKey: "legacy")
let folder = base.appendingPathComponent("cache")
let cache = AudioMeterFileCache<TestMeter>(directory: folder, defaults: defaults, legacyKey: "legacy")
// Newer per-track data must win over migration.
try cache.write(TestMeter(value: 999), key: "song0")
let first = try cache.read("song0")
assert(first == TestMeter(value: 999))
assert(defaults.data(forKey: "legacy") == nil)
let fileCount = try FileManager.default.contentsOfDirectory(atPath: folder.path).count
assert(fileCount == 8)
for i in 1..<8 { let value = try cache.read("song\(i)"); assert(value == TestMeter(value: i)) }
// Remove files: recently read entries remain; evicted entries cannot be served.
for file in try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil) { try FileManager.default.removeItem(at: file) }
let warm = try cache.read("song7"); assert(warm == TestMeter(value: 7))
let evicted = try cache.read("song1"); assert(evicted == nil)
// Migration interrupted by a write failure retains the entire legacy blob.
defaults.set(original, forKey: "legacy-failure")
let blocked = base.appendingPathComponent("blocked")
try Data([1]).write(to: blocked)
let retry = AudioMeterFileCache<TestMeter>(directory: blocked, defaults: defaults, legacyKey: "legacy-failure")
do { try retry.migrateLegacyIfNeeded(); assertionFailure("expected write failure") } catch {}
assert(defaults.data(forKey: "legacy-failure") == original)
try FileManager.default.removeItem(at: blocked)
let recovered = try retry.read("song3"); assert(recovered == TestMeter(value: 3))
assert(defaults.data(forKey: "legacy-failure") == nil)
defaults.set(Data("invalid-json".utf8), forKey: "corrupt-legacy")
let corrupt = AudioMeterFileCache<TestMeter>(directory: base.appendingPathComponent("valid-new"), defaults: defaults, legacyKey: "corrupt-legacy")
try corrupt.write(TestMeter(value: 42), key: "new")
let validNew = try corrupt.read("new"); assert(validNew == TestMeter(value: 42))
assert(defaults.data(forKey: "corrupt-legacy") != nil)
print("PASS migration, precedence, memory bound, interruption and corrupt-legacy recovery")
