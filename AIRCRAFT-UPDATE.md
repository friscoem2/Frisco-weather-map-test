# Aircraft error reporting update

The original response `Weather provider request failed` does not identify the cause. It can occur during OpenSky sign-in, fetching data, or reading a response. A 502 alone does not prove the credentials are incorrect or that OpenSky blocked the hosting provider.

This update trims accidental surrounding whitespace from OpenSky environment values, validates provider responses, logs safe diagnostic fields in Vercel, and displays the actual diagnostic in the Aircraft panel. Credentials remain in environment variables. No new variables are needed.

## Apply the patch

Copy the patch's `lib` and `public` folders into the existing GitHub repository root, merging folders and replacing the matching files. Keep the existing `api`, `vercel.json`, and project files. Commit the changes and let Vercel redeploy.

After deployment, open `/api/health` on your site. `aircraftApiVersion: 2` confirms the updated handler is running. Reload the app to pick up the updated Aircraft panel. Turn Aircraft on again. If the error remains, copy the new response JSON. You can also find a safe `OpenSky request failed` entry in the Vercel function logs.

| Diagnostic | What it establishes |
| --- | --- |
| `OPENSKY_NOT_CONFIGURED` | An OpenSky environment value is missing or blank |
| `OPENSKY_CONFIG_INVALID` | A credential contains an internal line break |
| `OPENSKY_AUTH_HTTP` | Sign-in returned an HTTP error; `upstreamStatus` gives its status |
| `OPENSKY_DNS_FAILED` | The hosting server could not resolve the OpenSky hostname |
| `OPENSKY_CONNECTION_FAILED` | A connection failed; `networkCode` provides a safe Node error code when available |
| `OPENSKY_TIMEOUT` | Sign-in or the aircraft data request timed out |
| `OPENSKY_REDIRECT` | An unexpected redirect was blocked without forwarding credentials |
| `OPENSKY_INVALID_RESPONSE` | The provider returned invalid JSON or an unexpected data format |
| `OPENSKY_TOKEN_INVALID` | Sign-in returned no usable access token |
| `OPENSKY_STATES_HTTP` | The aircraft data service returned an HTTP error |

`stage: authentication` means sign-in failed. `stage: states` means the aircraft data request failed after sign-in. The health check only confirms environment settings are present; it does not verify them against OpenSky.

This patch improves diagnosis and handles credential whitespace. It is not confirmation that the live provider connection is repaired. The reported deployment could not be reached from the verification environment, and the next response is needed to establish the underlying connection problem.
