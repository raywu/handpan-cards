"use strict";

function startWaitlistAnalytics({window, document}) {
  const measurementId = "G-QTYWB2HSSV";
  const {location, navigator} = window;
  if (location.origin !== "https://handpantheory.com" || navigator.webdriver
      || !/^\/(?:de\/|es\/|fr\/|it\/|ja\/|zh-hans\/|zh-hant\/)?dots\/waitlist\/?$/.test(location.pathname)) {
    return;
  }

  // Enhanced Measurement can read the browser URL independently of the event payload.
  if (location.hash || (location.search && !/^\?size=(?:compact-24|large-72)$/.test(location.search))) {
    return;
  }

  let referrer = "";
  if (document.referrer) {
    try {
      const source = new URL(document.referrer);
      if (source.protocol === "https:" || source.protocol === "http:") referrer = source.origin;
    } catch {
      // Unavailable and malformed referrers have the same empty value.
    }
  }
  const page = {page_location: location.origin + location.pathname, page_referrer: referrer};
  const adsDenied = {ad_storage: "denied", ad_user_data: "denied", ad_personalization: "denied"};
  window.dataLayer = window.dataLayer || [];
  function tag() { window.dataLayer.push(arguments); }

  tag("consent", "default", {...adsDenied, analytics_storage: "granted"});
  tag("consent", "default", {...adsDenied, analytics_storage: "denied",
    region: ["AT","BE","BG","HR","CY","CZ","DK","EE","FI","FR","DE","GR","HU","IE","IT","LV","LT","LU","MT","NL","PL","PT","RO","SK","SI","ES","SE","IS","LI","NO","GB","CH"]});
  tag("js", new Date());
  tag("config", measurementId, {...page, send_page_view: false,
    allow_google_signals: false, allow_ad_personalization_signals: false});
  tag("event", "page_view", page);

  const script = document.createElement("script");
  script.async = true;
  script.src = "https://www.googletagmanager.com/gtag/js?id=" + measurementId;
  document.head.appendChild(script);

  return {joined: () => tag("event", "note_dots_waitlist_join", page)};
}

if (typeof module === "object" && module.exports) module.exports = {startWaitlistAnalytics};
else globalThis.HandpanNoteDotsAnalytics = startWaitlistAnalytics({window, document});
