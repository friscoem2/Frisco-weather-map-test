# OpenSky connection fallback

The reported error is `UND_ERR_CONNECT_TIMEOUT` at `stage: authentication`. Vercel could not establish the connection to OpenSky sign-in. That attempt did not validate the API credentials.

This update adds one fallback through Node's HTTPS client using IPv4 when Undici reports that specific connection timeout. It uses the same official OpenSky endpoints, normal certificate verification, the existing credentials, and no redirects. After a successful fallback, that warm server instance reuses the IPv4 transport for OpenSky. Other failures do not trigger repeated connection attempts. Fetch attempts have a 12 second deadline and IPv4 attempts have an 8 second deadline.

No new environment variables or dependencies are needed.

## Apply

1. Merge the included `lib`, `public`, and `tests` folders into your existing repository. Replace matching files and include the new `lib/opensky-transport.mjs` file.
2. Commit and let Vercel redeploy.
3. Open `/api/health`. `aircraftApiVersion: 3` confirms this version is running.
4. Reload the app and enable Aircraft.

If the IPv4 connection works, the aircraft data will load. The health endpoint may show `aircraftTransport: ipv4` on that same warm instance. Separate instances can report a different transport until they make a request.

If it still fails, the response includes `transport: ipv4` and `initialNetworkCode: UND_ERR_CONNECT_TIMEOUT`. That establishes that the fallback was attempted. The remaining problem needs investigation of the hosting network or OpenSky availability/access, rather than more credential changes. This update has controlled tests; the actual Vercel to OpenSky connection must be checked after deployment.

OpenSky's official repository warns that it may block AWS and other hyperscalers. The original timeout alone does not prove a block. This transport cannot override such a restriction. If the hosting network is denied access, ask OpenSky which hosting route it supports or use another supported aircraft data provider. Increasing a request timeout will not fix a denied network route.

References:

* https://github.com/openskynetwork/opensky-api/blob/master/README.md
* https://nodejs.org/docs/latest-v24.x/api/https.html
