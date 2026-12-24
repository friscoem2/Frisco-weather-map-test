'use strict';

// The national alert list is far bigger than a hosted function may return (about 4.5 MB on Vercel), and most of
// it is codes and link lists the app never shows. Every alert stays; only the unused fields go.
const FIELDS = ['@id', 'id', 'event', 'headline', 'description', 'instruction', 'areaDesc', 'senderName', 'severity', 'certainty', 'urgency', 'sent', 'effective', 'onset', 'expires', 'ends'];

const isAlertList = url => url.hostname === 'api.weather.gov' && url.pathname.startsWith('/alerts/active');
const isAlertShapes = url => url.hostname === 'mapservices.weather.noaa.gov' && url.pathname.includes('/WWA/watch_warn_adv/');

function slimAlerts(body) {
  const data = JSON.parse(body.toString('utf8'));
  if (!Array.isArray(data?.features)) return body;
  const features = data.features.map(({ id, geometry, properties }) => {
    const kept = {};
    for (const name of FIELDS) if (properties?.[name] != null) kept[name] = properties[name];
    // County codes place an alert when nothing else gives it a shape.
    if (properties?.geocode?.SAME) kept.geocode = { SAME: properties.geocode.SAME };
    return { type: 'Feature', id, geometry: geometry ?? null, properties: kept };
  });
  return Buffer.from(JSON.stringify({ type: 'FeatureCollection', updated: data.updated, features }));
}

module.exports = { isAlertList, isAlertShapes, slimAlerts };
