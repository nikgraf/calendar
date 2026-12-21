// Solunivo Reminders bridge: EventKit reminders as plain JSON.
//
// ONE source for two native hosts — the macOS helper (SPM executable) and
// the iOS Expo module — each of which symlinks this file into its target.
// The JSON shape is the contract in packages/reminders/src/protocol.ts;
// keep the three in step.
//
// Concurrency: EKEventStore and its items are not Sendable, so every
// touch happens inside the `RemindersBridge` actor and only plain DTOs
// leave it. Fetch completions run on EventKit's own queue; they convert
// to DTOs right there and resume with those.
import CoreLocation
import EventKit
import Foundation

struct ReminderListDTO: Sendable {
  let allowsModifications: Bool
  let colorHex: String?
  let id: String
  let title: String

  func toDictionary() -> [String: Any] {
    var out: [String: Any] = [
      "allowsModifications": allowsModifications, "id": id, "title": title,
    ]
    if let colorHex { out["colorHex"] = colorHex }
    return out
  }
}

/// One BYDAY entry: a weekday code plus, on monthly rules, its ordinal (1…4, -1 = last; 0 = none).
struct ReminderDayOfWeekDTO: Sendable {
  let ordinal: Int
  let weekday: String

  func toDictionary() -> [String: Any] {
    ordinal == 0 ? ["weekday": weekday] : ["ordinal": ordinal, "weekday": weekday]
  }
}

struct ReminderRecurrenceDTO: Sendable {
  let byDay: [ReminderDayOfWeekDTO]
  let count: Int?
  let freq: String
  let interval: Int
  let unsupported: Bool
  let untilDate: String?

  func toDictionary() -> [String: Any] {
    if unsupported { return ["unsupported": true] }
    var out: [String: Any] = ["freq": freq, "interval": interval]
    if !byDay.isEmpty { out["byDay"] = byDay.map { $0.toDictionary() } }
    if let count { out["count"] = count }
    if let untilDate { out["untilDate"] = untilDate }
    return out
  }
}

/// An alarm that fires on arriving at or leaving a place (EventKit's
/// proximity alarm). It is not an offset from the due time, so `alarms`
/// never lists it, and a write of `alarms` leaves it as it is.
struct ReminderLocationAlarmDTO: Sendable {
  let lat: Double?
  let lng: Double?
  /// "enter" or "leave", EventKit's names.
  let proximity: String
  /// Metres; nil when EventKit keeps its default (0).
  let radius: Double?
  let title: String

  func toDictionary() -> [String: Any] {
    var out: [String: Any] = ["proximity": proximity, "title": title]
    if let lat { out["lat"] = lat }
    if let lng { out["lng"] = lng }
    if let radius { out["radius"] = radius }
    return out
  }
}

struct ReminderDTO: Sendable {
  let alarms: [Int]
  let completed: Bool
  let completedAt: Int?
  let dueDate: String?
  let dueTime: String?
  /// The due instant of a timed reminder that carries its own time zone.
  let dueUtc: Int?
  /// `calendarItemExternalIdentifier`: unlike `id`, the same on every
  /// device the reminder syncs to.
  let externalId: String?
  let id: String
  let listId: String
  let locationAlarms: [ReminderLocationAlarmDTO]
  let notes: String?
  let priority: Int
  let recurrence: ReminderRecurrenceDTO?
  let title: String
  let updatedAt: Int
  let url: String?

  func toDictionary() -> [String: Any] {
    var out: [String: Any] = [
      "alarms": alarms, "completed": completed, "id": id, "listId": listId,
      "priority": priority, "title": title, "updatedAt": updatedAt,
    ]
    if let completedAt { out["completedAt"] = completedAt }
    if let dueDate { out["dueDate"] = dueDate }
    if let dueTime { out["dueTime"] = dueTime }
    if let dueUtc { out["dueUtc"] = dueUtc }
    if let externalId { out["externalId"] = externalId }
    if !locationAlarms.isEmpty { out["locationAlarms"] = locationAlarms.map { $0.toDictionary() } }
    if let notes { out["notes"] = notes }
    if let recurrence { out["recurrence"] = recurrence.toDictionary() }
    if let url { out["url"] = url }
    return out
  }
}

/// Sendable JSON tree: `[String: Any]` cannot cross into the actor under
/// Swift 6 strict concurrency, so write payloads travel as this and are
/// unwrapped back to Foundation values inside.
enum JSONNode: Sendable {
  case array([JSONNode])
  case bool(Bool)
  case null
  case number(Double)
  case object([String: JSONNode])
  case string(String)

  init(any value: Any) {
    switch value {
    case let node as JSONNode: self = node
    case is NSNull: self = .null
    case let text as String: self = .string(text)
    case let flag as Bool: self = .bool(flag)
    case let int as Int: self = .number(Double(int))
    case let double as Double: self = .number(double)
    case let number as NSNumber: self = .number(number.doubleValue)
    case let items as [Any]: self = .array(items.map { JSONNode(any: $0) })
    case let fields as [String: Any]: self = .object(fields.mapValues { JSONNode(any: $0) })
    default: self = .null
    }
  }

  static func object(_ fields: [String: Any]) -> [String: JSONNode] {
    fields.mapValues { JSONNode(any: $0) }
  }

  /// Back to the Foundation shape `apply` reads (NSNull for null; whole
  /// numbers as Int so `as? Int` casts behave).
  var any: Any {
    switch self {
    case .array(let items): return items.map { $0.any }
    case .bool(let flag): return flag
    case .null: return NSNull()
    case .number(let value):
      return value.rounded() == value && abs(value) < 1e15 ? Int(value) : value
    case .object(let fields): return fields.mapValues { $0.any }
    case .string(let text): return text
    }
  }
}

enum RemindersBridgeError: Error, Sendable {
  case accessDenied(String)
  case badRequest(String)
  case notFound(String)
  case saveFailed(String)

  /// Prefixed so the TS client can map access failures to a typed error.
  var message: String {
    switch self {
    case .accessDenied(let status): return "accessDenied: \(status)"
    case .badRequest(let text): return "badRequest: \(text)"
    case .notFound(let text): return "notFound: \(text)"
    case .saveFailed(let text): return "saveFailed: \(text)"
    }
  }
}

// MARK: - Date helpers (device zone, as the protocol specifies)
//
// Built on each use, never stored: a stored value keeps the zone it was
// made in, and after travel every reminder would read and write in the
// old zone until a relaunch.

private var dayFormatter: DateFormatter {
  let f = DateFormatter()
  f.calendar = Calendar(identifier: .gregorian)
  f.locale = Locale(identifier: "en_US_POSIX")
  f.timeZone = TimeZone.current
  f.dateFormat = "yyyy-MM-dd"
  return f
}

/// The wire format is ISO-8601 Gregorian whatever the device calendar is
/// set to (Buddhist, Japanese, Hebrew …): resolving "2026-09-10" through
/// `Calendar.current` on such a device would read 2026 as a year of that
/// calendar. Every conversion between components and wire strings goes
/// through this one.
private var gregorian: Calendar {
  var c = Calendar(identifier: .gregorian)
  c.timeZone = TimeZone.current
  return c
}

private func pad2(_ value: Int) -> String { value < 10 ? "0\(value)" : "\(value)" }

private func dueStrings(_ components: DateComponents?) -> (date: String?, time: String?) {
  guard var c = components, c.year != nil, c.month != nil, c.day != nil else {
    return (nil, nil)
  }
  // Components carry the calendar they were written with, and a timed
  // reminder created in another zone carries that zone too; the protocol
  // speaks Gregorian device-local wall clock. Resolve the components in
  // their own calendar to an instant, then read that back through
  // `gregorian`. All-day components have no zone semantics: drop any zone
  // so they resolve at local midnight and the date stays as written.
  let timed = c.hour != nil
  if !timed { c.timeZone = nil }
  var source = Calendar(identifier: c.calendar?.identifier ?? .gregorian)
  source.timeZone = TimeZone.current
  guard let instant = source.date(from: c) else { return (nil, nil) }
  let local = gregorian.dateComponents([.year, .month, .day, .hour, .minute], from: instant)
  guard let year = local.year, let month = local.month, let day = local.day else {
    return (nil, nil)
  }
  let date = "\(year)-\(pad2(month))-\(pad2(day))"
  guard timed, let h = local.hour else { return (date, nil) }
  return (date, "\(pad2(h)):\(pad2(local.minute ?? 0))")
}

/// The instant a timed reminder is due, when its components name a time
/// zone. `dueStrings` reads the same instant as this device's wall clock,
/// which differs between two devices in different zones; this does not.
/// A floating reminder (no zone) has no instant of its own.
private func dueInstant(_ components: DateComponents?) -> Int? {
  guard let c = components, c.year != nil, c.month != nil, c.day != nil, c.hour != nil,
    let zone = c.timeZone
  else { return nil }
  var source = Calendar(identifier: c.calendar?.identifier ?? .gregorian)
  source.timeZone = zone
  guard let instant = source.date(from: c) else { return nil }
  return Int((instant.timeIntervalSince1970 * 1000).rounded())
}

private func parseDay(_ text: String) -> (year: Int, month: Int, day: Int)? {
  let parts = text.split(separator: "-").compactMap { Int($0) }
  guard parts.count == 3 else { return nil }
  return (parts[0], parts[1], parts[2])
}

private func parseTime(_ text: String) -> (hour: Int, minute: Int)? {
  let parts = text.split(separator: ":").compactMap { Int($0) }
  guard parts.count == 2 else { return nil }
  return (parts[0], parts[1])
}

private func dueComponents(date: String, time: String?) -> DateComponents? {
  guard let day = parseDay(date) else { return nil }
  var c = DateComponents()
  c.calendar = gregorian
  c.timeZone = TimeZone.current
  c.year = day.year
  c.month = day.month
  c.day = day.day
  if let time, let t = parseTime(time) {
    c.hour = t.hour
    c.minute = t.minute
  }
  return c
}

private func hexColor(_ cgColor: CGColor?) -> String? {
  guard let cgColor,
    let rgb = cgColor.converted(
      to: CGColorSpace(name: CGColorSpace.sRGB)!, intent: .defaultIntent, options: nil),
    let parts = rgb.components, parts.count >= 3
  else { return nil }
  let r = Int((parts[0] * 255).rounded())
  let g = Int((parts[1] * 255).rounded())
  let b = Int((parts[2] * 255).rounded())
  return String(format: "#%02x%02x%02x", r, g, b)
}

// Same table as AppleCalendarBridge.swift: the two bridges are separate
// symlinked sources with no shared module. EKWeekday counts from Sunday = 1.
private let weekdays: [(String, EKWeekday)] = [
  ("SU", .sunday), ("MO", .monday), ("TU", .tuesday), ("WE", .wednesday),
  ("TH", .thursday), ("FR", .friday), ("SA", .saturday),
]

private func weekdayName(_ day: EKWeekday) -> String {
  weekdays.first { $0.1 == day }?.0 ?? "MO"
}

private func ints(_ numbers: [NSNumber]?) -> [Int] { (numbers ?? []).map { $0.intValue } }

/// The ordinals the app's monthly picker offers; 0 means "no ordinal".
private let monthlyOrdinals: Set<Int> = [1, 2, 3, 4, -1]

/// The by-day entries of a rule the app can express, or nil when the
/// rule is exotic. Weekly: plain weekdays (no week numbers, no positions).
/// Monthly: one weekday with its ordinal, stored by EventKit either as the
/// day's weekNumber or as a position (`setPositions`) on a plain day —
/// both read as the same rule. Daily and yearly: no by-day parts at all.
private func expressibleByDay(_ rule: EKRecurrenceRule) -> [ReminderDayOfWeekDTO]? {
  let days = rule.daysOfTheWeek ?? []
  let positions = ints(rule.setPositions)
  switch rule.frequency {
  case .weekly:
    guard positions.isEmpty, days.allSatisfy({ $0.weekNumber == 0 }) else { return nil }
    return days.map { ReminderDayOfWeekDTO(ordinal: 0, weekday: weekdayName($0.dayOfTheWeek)) }
  case .monthly:
    if days.isEmpty && positions.isEmpty { return [] }
    guard days.count == 1, let day = days.first else { return nil }
    let ordinal: Int
    if positions.isEmpty {
      ordinal = day.weekNumber
    } else if positions.count == 1, day.weekNumber == 0, let position = positions.first {
      ordinal = position
    } else {
      return nil
    }
    guard monthlyOrdinals.contains(ordinal) else { return nil }
    return [ReminderDayOfWeekDTO(ordinal: ordinal, weekday: weekdayName(day.dayOfTheWeek))]
  default:
    return days.isEmpty && positions.isEmpty ? [] : nil
  }
}

private func frequencyName(_ f: EKRecurrenceFrequency) -> String {
  switch f {
  case .daily: return "daily"
  case .weekly: return "weekly"
  case .monthly: return "monthly"
  case .yearly: return "yearly"
  @unknown default: return "daily"
  }
}

private func frequency(named name: String) -> EKRecurrenceFrequency? {
  switch name {
  case "daily": return .daily
  case "weekly": return .weekly
  case "monthly": return .monthly
  case "yearly": return .yearly
  default: return nil
  }
}

/// A JSON number as an Int within `range`, or nil. JSON carries any
/// double; `Int(someDouble)` traps on values outside Int's range (1e20,
/// infinity), which would take the helper — or the iOS app — down with
/// it. Callers turn nil into `badRequest`.
private func boundedInt(_ value: Any?, _ range: ClosedRange<Int>) -> Int? {
  let whole: Int?
  if let n = value as? Int {
    whole = n
  } else if let d = value as? Double, d.isFinite, d.rounded() == d {
    whole = Int(exactly: d)
  } else {
    whole = nil
  }
  guard let whole, range.contains(whole) else { return nil }
  return whole
}

/// Bounds for the numbers a ReminderWrite carries.
private enum Bounds {
  static let priority = 0...9
  /// Relative alarm offsets in minutes: a year either side is far beyond
  /// what Reminders.app itself offers.
  static let alarmMinutes = -527_040...527_040
  static let interval = 1...999
  static let count = 1...999
  /// A location alarm's radius in metres: well past any geofence iOS keeps.
  static let radiusMetres = 0.0...100_000.0
}

/// An alarm at an offset from the due time: the only kind `alarms` lists
/// and a write of `alarms` replaces. EventKit reads a location alarm back
/// with a relative offset of 0 and no absolute date (probed on the iOS
/// simulator), so the offset alone would call it "at the due time".
private func isRelativeAlarm(_ alarm: EKAlarm) -> Bool {
  alarm.absoluteDate == nil && alarm.proximity == .none && alarm.structuredLocation == nil
}

private func isLocationAlarm(_ alarm: EKAlarm) -> Bool {
  alarm.proximity == .enter || alarm.proximity == .leave
}

private func locationAlarmDTO(_ alarm: EKAlarm) -> ReminderLocationAlarmDTO {
  let place = alarm.structuredLocation
  // A place saved without coordinates reads back at 0,0 (probed on the
  // iOS simulator): no coordinates, not a point in the Gulf of Guinea.
  let located = place?.geoLocation?.coordinate
  let coordinate = located.flatMap { $0.latitude == 0 && $0.longitude == 0 ? nil : $0 }
  let radius = place?.radius ?? 0
  return ReminderLocationAlarmDTO(
    lat: coordinate?.latitude,
    lng: coordinate?.longitude,
    proximity: alarm.proximity == .leave ? "leave" : "enter",
    radius: radius > 0 ? radius : nil,
    title: place?.title ?? "")
}

/// A ReminderWrite's `locationAlarms` entry as an EKAlarm, or badRequest.
private func locationAlarm(from value: Any) throws -> EKAlarm {
  guard let fields = value as? [String: Any] else {
    throw RemindersBridgeError.badRequest("locationAlarms entries must be objects")
  }
  let proximity: EKAlarmProximity
  switch fields["proximity"] as? String {
  case "enter": proximity = .enter
  case "leave": proximity = .leave
  default: throw RemindersBridgeError.badRequest("locationAlarms proximity must be enter|leave")
  }
  guard let title = fields["title"] as? String else {
    throw RemindersBridgeError.badRequest("locationAlarms title must be a string")
  }
  let place = EKStructuredLocation(title: title)
  let lat = fields["lat"].flatMap { $0 is NSNull ? nil : $0 }
  let lng = fields["lng"].flatMap { $0 is NSNull ? nil : $0 }
  if lat != nil || lng != nil {
    guard let latitude = finite(lat), let longitude = finite(lng),
      (-90...90).contains(latitude), (-180...180).contains(longitude)
    else {
      throw RemindersBridgeError.badRequest("locationAlarms lat and lng must be a coordinate")
    }
    place.geoLocation = CLLocation(latitude: latitude, longitude: longitude)
  }
  if let raw = fields["radius"], !(raw is NSNull) {
    guard let radius = finite(raw), Bounds.radiusMetres.contains(radius) else {
      throw RemindersBridgeError.badRequest("locationAlarms radius must be 0…100000 metres")
    }
    place.radius = radius
  }
  let alarm = EKAlarm()
  alarm.structuredLocation = place
  alarm.proximity = proximity
  return alarm
}

/// A JSON number as a finite Double, or nil.
private func finite(_ value: Any?) -> Double? {
  if let n = value as? Int { return Double(n) }
  if let d = value as? Double, d.isFinite { return d }
  return nil
}

private func reminderDTO(_ reminder: EKReminder) -> ReminderDTO {
  let due = dueStrings(reminder.dueDateComponents)
  let allAlarms = reminder.alarms ?? []
  let relativeAlarms = allAlarms.filter(isRelativeAlarm)
    .map { Int(($0.relativeOffset / 60).rounded()) }
  var recurrence: ReminderRecurrenceDTO? = nil
  if let rules = reminder.recurrenceRules, let rule = rules.first {
    let otherParts =
      !(rule.daysOfTheMonth ?? []).isEmpty || !(rule.monthsOfTheYear ?? []).isEmpty
      || !(rule.weeksOfTheYear ?? []).isEmpty || !(rule.daysOfTheYear ?? []).isEmpty
    let byDay = rules.count > 1 || otherParts ? nil : expressibleByDay(rule)
    if let byDay {
      var count: Int? = nil
      var until: String? = nil
      if let end = rule.recurrenceEnd {
        if end.occurrenceCount > 0 {
          count = end.occurrenceCount
        } else if let endDate = end.endDate {
          until = dayFormatter.string(from: endDate)
        }
      }
      recurrence = ReminderRecurrenceDTO(
        byDay: byDay, count: count, freq: frequencyName(rule.frequency), interval: rule.interval,
        unsupported: false, untilDate: until)
    } else {
      recurrence = ReminderRecurrenceDTO(
        byDay: [], count: nil, freq: "daily", interval: 1, unsupported: true, untilDate: nil)
    }
  }
  return ReminderDTO(
    alarms: relativeAlarms,
    completed: reminder.isCompleted,
    completedAt: reminder.completionDate.map { Int($0.timeIntervalSince1970 * 1000) },
    dueDate: due.date,
    dueTime: due.time,
    dueUtc: dueInstant(reminder.dueDateComponents),
    externalId: reminder.calendarItemExternalIdentifier,
    id: reminder.calendarItemIdentifier,
    listId: reminder.calendar.calendarIdentifier,
    locationAlarms: allAlarms.filter(isLocationAlarm).map(locationAlarmDTO),
    notes: reminder.notes,
    priority: reminder.priority,
    recurrence: recurrence,
    title: reminder.title ?? "",
    updatedAt: Int(
      (reminder.lastModifiedDate ?? reminder.creationDate ?? Date()).timeIntervalSince1970
        * 1000),
    url: reminder.url?.absoluteString)
}

// MARK: - The actor

actor RemindersBridge {
  static let shared = RemindersBridge()

  private let store = EKEventStore()
  private var changeObserver: NSObjectProtocol?

  /// Calls `handler` whenever EventKit's database changes (any app, any
  /// item type — including our own write-throughs, which the caller's
  /// diff then finds unchanged). Latency only: the periodic pass stays
  /// the correctness mechanism, because this reaches a live observer only.
  func observeChanges(_ handler: @escaping @Sendable () -> Void) {
    // The latest caller wins: after a JS reload (`reloadAsync`, a PR
    // channel) a new module instance asks again, and the old handler's
    // module is gone, so keeping the first observer went silent.
    if let changeObserver { NotificationCenter.default.removeObserver(changeObserver) }
    changeObserver = NotificationCenter.default.addObserver(
      forName: .EKEventStoreChanged, object: store, queue: nil
    ) { _ in handler() }
  }

  // MARK: Access

  func status() -> String {
    let status = EKEventStore.authorizationStatus(for: .reminder)
    switch status {
    case .notDetermined: return "notDetermined"
    case .restricted: return "restricted"
    case .denied: return "denied"
    case .fullAccess: return "fullAccess"
    case .writeOnly: return "writeOnly"
    default: return "unavailable"
    }
  }

  func requestAccess() async -> Bool {
    let granted = (try? await store.requestFullAccessToReminders()) ?? false
    if granted {
      // The store was created before the grant (the pre-prompt status
      // call); a store instantiated without access can keep answering
      // with no calendars until reset.
      store.reset()
    }
    return granted
  }

  private func requireAccess() throws {
    let current = status()
    guard current == "fullAccess" else { throw RemindersBridgeError.accessDenied(current) }
  }

  // MARK: Lists

  func listLists() throws -> [ReminderListDTO] {
    try requireAccess()
    return store.calendars(for: .reminder).map { calendar in
      ReminderListDTO(
        allowsModifications: calendar.allowsContentModifications,
        colorHex: hexColor(calendar.cgColor),
        id: calendar.calendarIdentifier,
        title: calendar.title)
    }
  }

  // MARK: Reminders

  private func fetch(_ predicate: NSPredicate) async -> [ReminderDTO] {
    // The completion runs on EventKit's queue; convert there so only
    // Sendable DTOs cross back into the actor.
    await withCheckedContinuation { continuation in
      store.fetchReminders(matching: predicate) { reminders in
        continuation.resume(returning: (reminders ?? []).map(reminderDTO))
      }
    }
  }

  /// The complete mirror snapshot: every reminder's (list, id) so the
  /// caller can reconcile removals exactly, plus full rows only for
  /// reminders modified since `changedSince` (epoch ms; nil = all rows,
  /// i.e. the first pass or a rebuild). EventKit is local — one fetch of
  /// everything is cheap; what is not cheap is shipping every row over
  /// the bridge each pass, hence the delta.
  func snapshot(changedSince: Double?) async throws -> (ids: [(listId: String, id: String)], changed: [ReminderDTO]) {
    try requireAccess()
    let all = await fetch(store.predicateForReminders(in: nil))
    let ids = all.map { (listId: $0.listId, id: $0.id) }
    guard let since = changedSince, since.isFinite else { return (ids, all) }
    // Same clock-skew lag as the Google watermark: re-reading the overlap
    // is harmless (upserts only apply when strictly newer). Clamped: an
    // absurd stamp degrades to "everything", never to a trap.
    let floor = Int(min(max(since, 0), 1e15)) - 60_000
    return (ids, all.filter { $0.updatedAt >= floor })
  }

  private func find(_ id: String) throws -> EKReminder {
    guard let reminder = store.calendarItem(withIdentifier: id) as? EKReminder else {
      throw RemindersBridgeError.notFound(id)
    }
    return reminder
  }

  /// Applies a ReminderWrite (see protocol.ts): a missing key leaves the
  /// field alone, JSON null clears it.
  private func apply(_ changes: [String: Any], to reminder: EKReminder) throws {
    if let title = changes["title"] as? String { reminder.title = title }
    if changes.keys.contains("notes") {
      reminder.notes = changes["notes"] as? String
    }
    if changes.keys.contains("url") {
      reminder.url = (changes["url"] as? String).flatMap { URL(string: $0) }
    }
    if let raw = changes["priority"], !(raw is NSNull) {
      guard let priority = boundedInt(raw, Bounds.priority) else {
        throw RemindersBridgeError.badRequest("priority must be an integer 0…9")
      }
      reminder.priority = priority
    }
    if changes.keys.contains("dueDate") || changes.keys.contains("dueTime") {
      let existing = dueStrings(reminder.dueDateComponents)
      let date: String? =
        changes.keys.contains("dueDate") ? (changes["dueDate"] as? String) : existing.date
      let time: String? =
        changes.keys.contains("dueTime") ? (changes["dueTime"] as? String) : existing.time
      if let date {
        guard let components = dueComponents(date: date, time: time) else {
          throw RemindersBridgeError.badRequest("dueDate must be YYYY-MM-DD")
        }
        reminder.dueDateComponents = components
        // Reminders' own app keeps start == due for dated reminders.
        reminder.startDateComponents = components
      } else {
        reminder.dueDateComponents = nil
        reminder.startDateComponents = nil
      }
    }
    if changes.keys.contains("alarms") {
      // Only the offsets are replaced: an absolute alarm and an alarm at
      // a place stay as they are.
      let others = (reminder.alarms ?? []).filter { !isRelativeAlarm($0) }
      let offsets = try (changes["alarms"] as? [Any] ?? []).map { value -> Int in
        guard let minutes = boundedInt(value, Bounds.alarmMinutes) else {
          throw RemindersBridgeError.badRequest("alarms must be integer minutes within a year")
        }
        return minutes
      }
      reminder.alarms =
        others + offsets.map { EKAlarm(relativeOffset: TimeInterval($0 * 60)) }
    }
    if changes.keys.contains("locationAlarms") {
      // Replaces the alarms at a place and keeps every other one.
      let others = (reminder.alarms ?? []).filter { !isLocationAlarm($0) }
      let places = try (changes["locationAlarms"] as? [Any] ?? []).map(locationAlarm(from:))
      reminder.alarms = others + places
    }
    if changes.keys.contains("recurrence") {
      if let spec = changes["recurrence"] as? [String: Any] {
        if spec["unsupported"] as? Bool == true {
          // Never overwrite a rule we couldn't express.
        } else if let freqName = spec["freq"] as? String, let freq = frequency(named: freqName) {
          guard let interval = boundedInt(spec["interval"] ?? 1, Bounds.interval) else {
            throw RemindersBridgeError.badRequest("recurrence.interval must be an integer 1…999")
          }
          // The same shapes byDayError allows on the TS side.
          var days: [EKRecurrenceDayOfWeek] = []
          if let rawDays = spec["byDay"] as? [[String: Any]] {
            for raw in rawDays {
              guard let code = raw["weekday"] as? String,
                let weekday = weekdays.first(where: { $0.0 == code })?.1
              else {
                throw RemindersBridgeError.badRequest("recurrence.byDay weekday must be MO…SU")
              }
              var ordinal = 0
              if let rawOrdinal = raw["ordinal"], !(rawOrdinal is NSNull) {
                guard let value = boundedInt(rawOrdinal, -1...4), value != 0 else {
                  throw RemindersBridgeError.badRequest("recurrence.byDay ordinal must be 1…4 or -1")
                }
                ordinal = value
              }
              days.append(EKRecurrenceDayOfWeek(weekday, weekNumber: ordinal))
            }
          }
          if !days.isEmpty {
            switch freq {
            case .weekly:
              guard days.allSatisfy({ $0.weekNumber == 0 }) else {
                throw RemindersBridgeError.badRequest("a weekly recurrence.byDay takes no ordinals")
              }
            case .monthly:
              guard days.count == 1, days[0].weekNumber != 0 else {
                throw RemindersBridgeError.badRequest(
                  "a monthly recurrence.byDay takes exactly one weekday with an ordinal")
              }
            default:
              throw RemindersBridgeError.badRequest(
                "recurrence.byDay is only valid for weekly and monthly rules")
            }
          }
          var end: EKRecurrenceEnd? = nil
          if let rawCount = spec["count"], !(rawCount is NSNull) {
            guard let count = boundedInt(rawCount, Bounds.count) else {
              throw RemindersBridgeError.badRequest("recurrence.count must be an integer 1…999")
            }
            end = EKRecurrenceEnd(occurrenceCount: count)
          } else if let until = spec["untilDate"] as? String, let untilDate = dayFormatter.date(from: until) {
            end = EKRecurrenceEnd(end: untilDate)
          }
          reminder.recurrenceRules = [
            EKRecurrenceRule(
              recurrenceWith: freq, interval: interval, daysOfTheWeek: days.isEmpty ? nil : days,
              daysOfTheMonth: nil, monthsOfTheYear: nil, weeksOfTheYear: nil, daysOfTheYear: nil,
              setPositions: nil, end: end)
          ]
        } else {
          throw RemindersBridgeError.badRequest("recurrence.freq must be daily|weekly|monthly|yearly")
        }
      } else {
        reminder.recurrenceRules = nil
      }
    }
    if let listId = changes["listId"] as? String {
      guard let calendar = store.calendar(withIdentifier: listId) else {
        throw RemindersBridgeError.notFound("list \(listId)")
      }
      reminder.calendar = calendar
    }
  }

  private func save(_ reminder: EKReminder) throws -> ReminderDTO {
    do {
      try store.save(reminder, commit: true)
    } catch {
      throw RemindersBridgeError.saveFailed(error.localizedDescription)
    }
    return reminderDTO(reminder)
  }

  func create(listId: String, changes: [String: JSONNode]) throws -> ReminderDTO {
    try requireAccess()
    guard let calendar = store.calendar(withIdentifier: listId) else {
      throw RemindersBridgeError.notFound("list \(listId)")
    }
    let reminder = EKReminder(eventStore: store)
    reminder.calendar = calendar
    reminder.title = ""
    var withoutList = changes.mapValues { $0.any }
    withoutList.removeValue(forKey: "listId")
    try apply(withoutList, to: reminder)
    return try save(reminder)
  }

  func update(id: String, changes: [String: JSONNode]) throws -> ReminderDTO {
    try requireAccess()
    let reminder = try find(id)
    try apply(changes.mapValues { $0.any }, to: reminder)
    return try save(reminder)
  }

  func setCompleted(id: String, completed: Bool) throws -> ReminderDTO {
    try requireAccess()
    let reminder = try find(id)
    // EventKit stamps completionDate itself when isCompleted flips.
    reminder.isCompleted = completed
    return try save(reminder)
  }

  func delete(id: String) throws {
    try requireAccess()
    let reminder = try find(id)
    do {
      try store.remove(reminder, commit: true)
    } catch {
      throw RemindersBridgeError.saveFailed(error.localizedDescription)
    }
  }
}

// MARK: - Method dispatch shared by both hosts

enum RemindersDispatch {
  /// `method` is the protocol name ("reminders.list"); `params` the decoded
  /// JSON object. Returns the JSON result object.
  static func invoke(method: String, params: [String: Any]) async throws -> [String: Any] {
    let bridge = RemindersBridge.shared
    switch method {
    case "reminders.status":
      return ["authorization": await bridge.status()]
    case "reminders.requestAccess":
      return ["granted": await bridge.requestAccess()]
    case "reminders.listLists":
      return ["lists": try await bridge.listLists().map { $0.toDictionary() }]
    case "reminders.snapshot":
      let since: Double? = (params["changedSince"] as? Double) ?? (params["changedSince"] as? Int).map(Double.init)
      let result = try await bridge.snapshot(changedSince: since)
      return [
        "changed": result.changed.map { $0.toDictionary() },
        "ids": result.ids.map { ["id": $0.id, "listId": $0.listId] },
      ]
    case "reminders.create":
      guard let listId = params["listId"] as? String else {
        throw RemindersBridgeError.badRequest("listId required")
      }
      let changes = JSONNode.object(params["reminder"] as? [String: Any] ?? [:])
      return ["reminder": try await bridge.create(listId: listId, changes: changes).toDictionary()]
    case "reminders.update":
      guard let id = params["id"] as? String else {
        throw RemindersBridgeError.badRequest("id required")
      }
      let changes = JSONNode.object(params["changes"] as? [String: Any] ?? [:])
      return ["reminder": try await bridge.update(id: id, changes: changes).toDictionary()]
    case "reminders.setCompleted":
      guard let id = params["id"] as? String, let completed = params["completed"] as? Bool else {
        throw RemindersBridgeError.badRequest("id and completed required")
      }
      return ["reminder": try await bridge.setCompleted(id: id, completed: completed).toDictionary()]
    case "reminders.delete":
      guard let id = params["id"] as? String else {
        throw RemindersBridgeError.badRequest("id required")
      }
      try await bridge.delete(id: id)
      return [:]
    default:
      throw RemindersBridgeError.badRequest("unknown reminders method: \(method)")
    }
  }
}
