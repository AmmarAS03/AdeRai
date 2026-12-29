// A stand-in for Garmin's Personal API: 120 rides, the latest one long and fading.
import { createServer } from "node:http";
import { Encoder, Profile } from "@garmin/fitsdk";
import { zipSync } from "fflate";

const DAY = 86400_000;
const stamp = (ms) => new Date(ms).toISOString().slice(0, 19).replace("T", " ");

function activity(i) {
  const at = Date.now() - i * DAY;
  return {
    activityId: 1000 + i,
    activityName: "Home Suburb Cycling",
    activityType: { typeKey: "cycling" },
    startTimeLocal: stamp(at),
    startTimeGMT: stamp(at),
    duration: i === 0 ? 14400.5 : 5400,
    distance: i === 0 ? 100000 : 40000,
    averageHR: 140, avgPower: 170, normPower: 180, activityTrainingLoad: 90.5, maxAvgPower_300: 250,
    hrTimeInZone_1: 600.2, hrTimeInZone_2: 1200,
    startLatitude: 12.3456, startLongitude: 65.4321, locationName: "Secret Street", ownerFullName: "Owner Name",
  };
}

function fitFile() {
  const encoder = new Encoder();
  const start = Date.now() - 3600_000;
  encoder.onMesg(Profile.MesgNum.FILE_ID, { type: "activity", manufacturer: "development", product: 1, timeCreated: new Date(start) });
  for (let i = 0; i < 400; i++) {
    encoder.onMesg(Profile.MesgNum.RECORD, {
      timestamp: new Date(start + i * 1000), power: [200, 180, 160, 140][Math.floor(i / 100)], heartRate: 150, cadence: 85,
    });
  }
  return Buffer.from(zipSync({ "1000_ACTIVITY.fit": encoder.close() }));
}

export function startFakeGarmin(port) {
  const activities = Array.from({ length: 120 }, (_, i) => activity(i));
  const state = { fail: 0, downloads: 0, sleepHours: 8 };
  const server = createServer((req, res) => {
    const url = new URL(req.url, "http://x");
    const send = (status, body = "", type = "application/json") => res.writeHead(status, { "content-type": type }).end(body);
    if (url.pathname.endsWith("/personal-api-key/token")) {
      return req.headers.authorization === "ApiKey fake-garmin-key" ? send(200, "fake-token", "text/plain") : send(401);
    }
    if (req.headers.authorization !== "Bearer fake-token") return send(401);
    if (state.fail) return send(state.fail);
    if (url.pathname.startsWith("/download-service/")) {
      state.downloads++;
      return send(200, fitFile(), "application/x-zip-compressed");
    }
    if (url.pathname.startsWith("/usersummary-service/")) {
      return send(200, JSON.stringify({ sleepingSeconds: state.sleepHours * 3600, restingHeartRate: 58, lastSevenDaysAvgRestingHeartRate: 57, totalSteps: 9999, averageStressLevel: 31, moderateIntensityMinutes: 10, vigorousIntensityMinutes: 5, bodyBatteryHighestValue: 76, bodyBatteryAtWakeTime: 76, bodyBatteryMostRecentValue: 55, minHeartRate: 47, maxHeartRate: 126 }));
    }
    if (url.pathname.endsWith("/dailyHeartRate")) {
      const start = Date.parse(`${url.searchParams.get("date")}T14:00:00Z`) - DAY;
      return send(200, JSON.stringify({ startTimestampGMT: new Date(start).toISOString().slice(0, -1), heartRateValues: [[start, 50], [start + 600_000, 60], [start + 1800_000, null], [start + 3600_000, 74]] }));
    }
    if (url.pathname.endsWith("/bodyBattery/reports/daily")) {
      const start = Date.parse(`${url.searchParams.get("startDate")}T14:00:00Z`) - DAY;
      return send(200, JSON.stringify([{ startTimestampGMT: new Date(start).toISOString().slice(0, -1), bodyBatteryValuesArray: [[start, 31], [start + 6 * 3600_000, 76], [start + 9 * 3600_000, 55]] }]));
    }
    if (url.pathname.startsWith("/hrv-service/")) {
      const end = Date.parse("2026-01-01T06:00:00Z");
      const at = (ms) => new Date(ms).toISOString().slice(0, -1);
      return send(200, JSON.stringify({ sleepStartTimestampGMT: at(end - state.sleepHours * 3600_000), sleepEndTimestampGMT: at(end), hrvSummary: { lastNightAvg: 61, baseline: { lowUpper: 47 } } }));
    }
    const since = url.searchParams.get("startDate") ?? "0";
    const start = Number(url.searchParams.get("start"));
    const page = activities.filter((a) => a.startTimeLocal >= since).slice(start, start + Number(url.searchParams.get("limit")));
    send(200, JSON.stringify(page));
  });
  return new Promise((resolve) => server.listen(port, "127.0.0.1", () => resolve({ activities, state, close: () => server.close() })));
}
