export type DeviceInfo = { title: string; mobile: boolean; browser: string; os: string };

export function describeUserAgent(userAgent: string | null | undefined): DeviceInfo {
  if (!userAgent) return { title: "Неизвестное устройство", mobile: false, browser: "Браузер", os: "Неизвестная ОС" };
  const ua = userAgent;
  const mobile = /Android|iPhone|iPad|iPod|Mobile/i.test(ua);
  let os = "Неизвестная ОС";
  if (/Windows/i.test(ua)) os = "Windows";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";
  let browser = "Браузер";
  if (/Edg\//i.test(ua)) browser = "Microsoft Edge";
  else if (/OPR\//i.test(ua)) browser = "Opera";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Chrome\//i.test(ua)) browser = "Chrome";
  else if (/Safari\//i.test(ua)) browser = "Safari";
  return { title: `${browser} · ${os}`, mobile, browser, os };
}
