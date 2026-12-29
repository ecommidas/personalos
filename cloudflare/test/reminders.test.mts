import { strict as assert } from "node:assert";
import { reminderFor, scheduleReminderFor } from "../src/reminders.ts";

const beforeReminder = Date.parse("2026-12-25T01:55:00.000Z");
const payload = {
  title: "Hoàn thành báo cáo",
  remind_time: "09:00",
  planned_date: "2026-12-25",
};

const planned = reminderFor(JSON.stringify(payload), 0, "Asia/Ho_Chi_Minh", beforeReminder);
assert.ok(planned, "Project Task có giờ nhắc và ngày lên lịch phải tạo reminder");
assert.equal(planned.fire_at, Date.parse("2026-12-25T02:00:00.000Z"));
assert.equal(planned.title, "Hoàn thành báo cáo");
assert.equal(planned.sent, 0);

const dueDate = reminderFor(JSON.stringify({ ...payload, due_date: "2026-12-26" }), 0, "Asia/Ho_Chi_Minh", beforeReminder);
assert.ok(dueDate);
assert.equal(dueDate.fire_at, Date.parse("2026-12-26T02:00:00.000Z"), "Ngày hạn được ưu tiên hơn ngày lên lịch");

assert.equal(reminderFor(JSON.stringify({ ...payload, done: true }), 0, "Asia/Ho_Chi_Minh", beforeReminder), null, "Việc đã hoàn thành không được nhắc");
assert.equal(reminderFor(JSON.stringify(payload), 1, "Asia/Ho_Chi_Minh", beforeReminder), null, "Việc đã xóa không được nhắc");
assert.equal(reminderFor(JSON.stringify({ ...payload, remind_time: "" }), 0, "Asia/Ho_Chi_Minh", beforeReminder), null, "Không có giờ nhắc thì không tạo reminder");
assert.equal(reminderFor(JSON.stringify({ ...payload, remind_time: "25:99" }), 0, "Asia/Ho_Chi_Minh", beforeReminder), null, "Giờ không hợp lệ thì không tạo reminder");
const sessionReminder=scheduleReminderFor(JSON.stringify({day:"2026-12-26",reminder_time:"09:15",done:0}),0,"Asia/Ho_Chi_Minh",beforeReminder,"Học AI");
assert.equal(sessionReminder?.title,"Học AI");assert.equal(sessionReminder?.fire_at,Date.parse("2026-12-26T02:15:00.000Z"));
const sessionBefore=scheduleReminderFor(JSON.stringify({day:"2026-12-26",start_time:"09:00",reminder_time:"before:15",done:0}),0,"Asia/Ho_Chi_Minh",beforeReminder,"Học AI");
assert.equal(sessionBefore?.fire_at,Date.parse("2026-12-26T01:45:00.000Z"),"Relative Daily reminder fires before its session start");
assert.equal(scheduleReminderFor(JSON.stringify({day:"2026-12-26",start_time:"09:00",reminder_time:"before:999",done:0}),0,"Asia/Ho_Chi_Minh",beforeReminder),null,"Relative reminder is bounded");
assert.equal(scheduleReminderFor(JSON.stringify({day:"2026-12-26",reminder_time:"09:15",done:1}),0,"Asia/Ho_Chi_Minh",beforeReminder),null);

const stale = reminderFor(JSON.stringify(payload), 0, "Asia/Ho_Chi_Minh", Date.parse("2026-12-25T02:20:00.000Z"));
assert.ok(stale);
assert.equal(stale.sent, 1, "Reminder đã quá 10 phút không được gửi muộn");

console.log("OK Project Task reminder rules");
