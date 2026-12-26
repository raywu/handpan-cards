// Inlined into the standalone player, generated chart guides and Main app.
const WIDGET_CAMPAIGN_FIELDS = ["utm_source", "utm_content", "utm_campaign"];

function widgetCampaignHost(host) {
  const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,58}[a-z0-9])$/;
  const reserved = /(^|\.)(localhost|handpantheory\.com|handpan-cards(?:-dev)?\.pages\.dev)$/;
  return host.length <= 253 && domain.test(host) && !reserved.test(host);
}

function readWidgetCampaign(url) {
  const { searchParams } = url;
  const fields = WIDGET_CAMPAIGN_FIELDS.map(key => searchParams.getAll(key));
  if (fields.some(values => values.length !== 1)) return null;
  const [[source], [content], [campaign]] = fields;
  if (campaign !== "embed_widget" || (source !== "unknown" && !widgetCampaignHost(source))) return null;
  for (const key of searchParams.keys()) {
    if (/^utm_/i.test(key) && !WIDGET_CAMPAIGN_FIELDS.includes(key)) return null;
  }
  return { campaign_source: source, campaign_content: content, campaign_name: campaign };
}
