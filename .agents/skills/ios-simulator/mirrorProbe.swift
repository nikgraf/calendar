import EventKit
import Foundation

// Probe for Maytide's Apple mirrors. Touches only the calendar it makes, named NAME.
let NAME = "Maytide probe"
let args = CommandLine.arguments
let mode = args.count > 1 ? args[1] : "sources"
let wanted = args.count > 2 ? args[2] : "iCloud"
let store = EKEventStore()
let granted = EKEventStore.authorizationStatus(for: .event) == .fullAccess
guard granted else { print("no calendar access"); exit(2) }

let source = store.sources.first { $0.title == wanted }
func probeCalendars() -> [EKCalendar] {
  store.calendars(for: .event).filter { $0.title == NAME && $0.source.title == wanted }
}
func events() -> [EKEvent] {
  let cals = probeCalendars()
  if cals.isEmpty { return [] }
  let day = 86400.0
  return store.events(matching: store.predicateForEvents(
    withStart: Date(timeIntervalSinceNow: -2 * day), end: Date(timeIntervalSinceNow: 20 * day), calendars: cals))
}
func show(_ e: EKEvent) {
  let fields: [String] = [
    "title=\(String(reflecting: e.title ?? ""))", "ext=\(e.calendarItemExternalIdentifier ?? "nil")",
    "item=\(e.calendarItemIdentifier)", "url=\(e.url?.absoluteString ?? "nil")",
    "notes=\(String(reflecting: e.notes ?? ""))", "loc=\(String(reflecting: e.location ?? ""))",
    "start=\(e.startDate.timeIntervalSince1970)", "end=\(e.endDate.timeIntervalSince1970)",
    "allDay=\(e.isAllDay)", "tz=\(e.timeZone?.identifier ?? "nil")",
  ]
  print(fields.joined(separator: " | "))
}
func make(_ title: String, hour: Double, in cal: EKCalendar) -> EKEvent {
  let e = EKEvent(eventStore: store)
  e.calendar = cal
  e.title = title
  e.location = "Café Ünï, 1. OG  "
  e.notes = "line one\r\nline two\n\n  trailing  "
  // The app's form (packages/core/src/mirror/marker.ts): devices that copy one
  // event share the key, and the hash of what they wrote differs.
  let hash = title.utf8.reduce(UInt64(5381)) { $0 &* 33 &+ UInt64($1) }
  let content = String(repeating: "0", count: 16) + String(hash, radix: 16)
  e.url = URL(string: "x-maytide-mirror:" + String(repeating: "ab", count: 20) + "." + String(repeating: "c", count: 12) + ".1." + content.suffix(16))
  let base = (Date().timeIntervalSince1970 / 86400).rounded(.down) * 86400 + 86400
  e.startDate = Date(timeIntervalSince1970: base + hour * 3600)
  e.endDate = e.startDate.addingTimeInterval(2700)
  e.timeZone = TimeZone(identifier: "Europe/Vienna")
  return e
}
do {
  switch mode {
  case "sources":
    for s in store.sources { print("\(s.title) type=\(s.sourceType.rawValue) calendars=\(s.calendars(for: .event).count)") }
  case "setup":
    guard let source else { print("no source \(wanted)"); exit(3) }
    guard probeCalendars().isEmpty else { print("already there"); break }
    let cal = EKCalendar(for: .event, eventStore: store)
    cal.title = NAME
    cal.source = source
    try store.saveCalendar(cal, commit: true)
    print("made \(cal.calendarIdentifier)")
  case "seed":
    // `seed <source> <title>`: one marked event, as a mirror writes it.
    guard let cal = probeCalendars().first else { print("run setup first"); exit(3) }
    let e = make(args.count > 3 ? args[3] : "Lunch with Ada", hour: 10, in: cal)
    try store.save(e, span: .thisEvent, commit: true)
    show(e)
  case "duplicate":
    // A second event with the first one's fields, set by hand: it shows how the
    // identifiers sort, not what Calendar's own Duplicate keeps.
    guard let first = events().first, let cal = probeCalendars().first else { print("nothing"); exit(3) }
    guard let copy = first.copy() as? EKEvent else { print("no copy"); exit(3) }
    print("copied object, same ext: \(copy.calendarItemExternalIdentifier == first.calendarItemExternalIdentifier)")
    let twin = EKEvent(eventStore: store)
    twin.calendar = cal
    twin.title = first.title
    twin.location = first.location
    twin.notes = first.notes
    twin.url = first.url
    twin.startDate = first.startDate
    twin.endDate = first.endDate
    twin.timeZone = first.timeZone
    try store.save(twin, span: .thisEvent, commit: true)
    show(twin)
  case "dump":
    store.refreshSourcesIfNecessary()
    let all = events()
    print("\(all.count) events in \(probeCalendars().count) calendar(s)")
    all.sorted { ($0.calendarItemExternalIdentifier ?? "") < ($1.calendarItemExternalIdentifier ?? "") }.forEach(show)
  case "clean":
    for cal in probeCalendars() { try store.removeCalendar(cal, commit: true) }
    print("left: \(probeCalendars().count)")
  default: print("unknown mode")
  }
  exit(0)
} catch { print("error: \(error)"); exit(1) }
