import messages from "./messages.json" with {type:"json"};

const escape = value => value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

export function confirmation(template, locale) {
  if (template !== "note-dots-v6" || !Object.hasOwn(messages, locale)) return null;
  const [subject, thanks, terms, manage] = messages[locale];
  const prefix = locale === "en" ? "" : "/" + locale.toLowerCase();
  const url = "https://handpantheory.com" + prefix + "/dots/waitlist/";
  const text = [subject, thanks, terms, manage + "\n" + url, "Handpan Theory"].join("\n\n");
  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;background:#f6f4ed;color:#242424">
    <div style="max-width:540px;margin:auto;padding:24px;font:16px/1.5 Arial,sans-serif;overflow-wrap:anywhere">
      <h1 style="font-size:24px;line-height:1.25">${escape(subject)}</h1>
      <p>${escape(thanks)}</p>
      <p>${escape(terms)}</p>
      <p><a style="color:#433884" href="${url}">${escape(manage)}</a></p>
      <p>Handpan Theory</p>
    </div></body></html>`;
  return {subject, text, html};
}
