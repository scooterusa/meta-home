This is a fork of the original Home Deck project GorgeousBodge repository. The readme from GorgeousBodge is below where it says "Home Deck". 

This fork has been modified and customized for my use, but can be adapted for use by others.

The customizations in this fork are:
- Cloudflare tunnel support
- Alarmo support (with working disarm/arm via pin entry)
- Show specific rooms/areas of interest and hide the rest
- Show only targeted switches, lights, controls of interest and hide the rest
- Show thermostat control in Climate and hide it in Hallway (no need to show it twice)
- Show temperature sensors in Climate tile - Clicking on each icon shows an information page with sensor name and temp in Fahrenheit using whole numbers with 1 decimal place.
- Provide garage door control with operational status (closing/closed/opening/open), near real time percentage update of opening/closing status
- Garage Door uses display name of "Garage Door" and not ESP32 name
- Select sensor entities are showing with click to show info only function
- iBeacon device location status that shows room location of devices
- Hide the TV function since it is not necessary for my use requirements


Again this fork is customized for my use and home setup. If you wish to use it with your home setup you will need to edit the two files below accordingly
- app.js
- api/ha.js



You will need to also have the following in order to use this fork:
- Cloudflare service token info. Make sure you have configured your zero trust application policy accordingly first
- Long Lived access token from Home Assistant.








# Home Deck

A Home Assistant dashboard built for **Meta Ray-Ban Display** glasses: a 600×600, dark, high-contrast HUD that you drive with the Neural Band (swipe to move, pinch to select).

- **Rooms** load automatically from your Home Assistant areas
- **Lights and switches** with a single pinch, plus brightness on dimmable lights (swipe left/right)
- **Garage doors** (HA `cover` entities): status (Open / Opening / Closing / Closed), − / + and a position slider (set it to any % open), plus Open/Close and Stop buttons
- **Heating / air conditioning** (HA `climate` entities): target temperature (single setpoint or low–high range), on/off, HVAC mode (heat / cool / auto…) and fan mode
- **Alarmo / alarm panel** (`alarm_control_panel`): live status, arm Home / Away / Night and disarm, with an on-screen keypad when the panel needs a code
- **Quick-access tiles** on Home for Alarm, Garage Doors, Climate, All Lights and All Switches, in addition to your Home Assistant areas
- **Samsung TV remote**: power, volume, mute, D-pad, home, back, source and playback, with hold-to-repeat
- **Your token stays secret.** A small server function talks to Home Assistant, so your token never reaches the browser

| Home | Room | Adjust | TV remote |
|---|---|---|---|
| ![Home screen](docs/home.png) | ![Room view](docs/room.png) | ![Brightness adjust](docs/adjust.png) | ![TV remote](docs/tv-remote.png) |

> Black is see-through on the Display's additive screen, so the UI is drawn with light (outlines and glow) rather than solid panels.

---

## What you need

- **Home Assistant** reachable from the internet over HTTPS. A [Nabu Casa](https://www.nabucasa.com/) subscription is the easiest way; any other secure external URL works too.
- A **long-lived access token** from Home Assistant (Profile → Security → Long-lived access tokens). Ideally create a separate Home Assistant user just for this app.
- Free **GitHub** and **Vercel** accounts.
- *Optional:* the **Samsung Smart TV** integration in Home Assistant for the TV remote (see [TV remote](#samsung-tv-remote)).

## Setup

### 1. Copy the code
Fork this repository, or create your own repo with these files:

```
index.html
style.css
app.js
icon-96.png
api/ha.js
```

### 2. Import it into Vercel
In Vercel, choose **Add New → Project** and import the repo.
- **Framework preset:** Other
- **Build command:** leave empty (no build step is needed)
- **Output directory:** leave as default

### 3. Add three environment variables
In the Vercel project, go to **Settings → Environment Variables**:

| Name | Value |
|---|---|
| `NABU_CASA_URL` | Your Home Assistant address, e.g. `https://abcd1234.ui.nabu.casa` (any external HA URL works) |
| `HA_TOKEN` | Your long-lived access token |
| `APP_KEY` | A random password for the app. **Letters and numbers only**, 16–30 characters |

> ⚠️ Avoid symbols in `APP_KEY`. Characters like `&`, `#`, `+` and `%` break the link in step 5.

Then **redeploy** (Deployments → ⋯ → Redeploy). Vercel only picks up variable changes on a new deployment.

### 4. Test it
Open `https://YOUR-PROJECT.vercel.app/?key=YOUR_APP_KEY` in a browser. Your rooms should appear, and the status in the top-right corner should read **Online**.

### 5. Add it to your glasses
In the Meta AI app, add a web app using the same link, **including** `?key=…`. The app remembers the key on the device and hides it from the address bar.

## Using it

| Gesture | Action |
|---|---|
| Swipe | Move between tiles |
| Pinch | Open a room / toggle a device / press a remote button |
| Hold | Repeat (volume, D-pad, seek) |
| Back | Return to the previous screen |

- Tiles with a **›** open an adjust screen (dimmable lights, thermostats, alarm). Swipe left or right to change the value, then pinch to confirm.
- **Amber** means on; **cyan** marks your current focus.

**Demo mode:** add `?demo` to the address (or open `index.html` straight from your computer) to try the app with sample data and no Home Assistant.

## Configuration

Settings are in the `CONFIG` block at the top of `app.js`:

| Setting | Default | What it does |
|---|---|---|
| `tvMediaPlayer` / `tvRemote` | `null` (auto-detect) | Set these to your TV's entity IDs if it isn't found automatically, e.g. `'media_player.samsung_tv'` |
| `domains` | light, switch, cover, climate, alarm_control_panel | Which kinds of device to show. `fan`, `scene` and `script` also work if you add them |
| `showGroups` | `true` | Show the Alarm / Garage Doors / Climate / All Lights / All Switches tiles on Home |
| `coverClasses` | `null` (all covers) | Limit covers by HA device class, e.g. `['garage']` |
| `coverStep` | `10` | % per + / − press on the garage door position slider |
| `tempUnit` | `'F'` | `'F'` or `'C'`. Only used for fallback limits when a thermostat doesn't report its own min / max / step |
| `maxCodeLength` | `8` | Longest code the alarm keypad accepts |
| `dimmableOpensDetail` | `true` | `false` makes a pinch on a dimmable light just toggle it |
| `brightnessStep` | `5` | Brightness change (%) per swipe |
| `pollMs` | `5000` | How often device states refresh (ms) |
| `keys` | arrow keys, Enter, Escape… | Map these to different keys if your input arrives differently |

**Rooms** come from Home Assistant **areas**: assign your devices to areas in Home Assistant. If your token can't read areas (this may need an admin user), the app groups devices by type instead.

## Samsung TV remote

- The **D-pad, Home, Back, Source and Menu** buttons send key commands. These need the `remote.*` entity from Home Assistant's **Samsung Smart TV** integration.
- **Power and volume** work through the TV's `media_player` entity, including when it comes from SmartThings.
- **Turning the TV on from fully off** usually needs Wake-on-LAN set up in the Samsung integration.

## Security

- `HA_TOKEN` is used only by `api/ha.js` on Vercel's servers. **Never put your token in `index.html`, `app.js` or any file the browser loads.** A Vercel website is public even when your Vercel settings are private.
- Every request must carry `APP_KEY`. Without it, the server function rejects the request.
- The function only allows reading states and a fixed list of services: on/off for lights, switches and fans; open / close / stop for covers; climate temperature, mode and on/off; alarm arm and disarm (**not** `alarm_trigger`); scenes, scripts, media players and the TV remote. Every call must name explicit entity IDs from the matching domain (no `area_id`, `device_id` or `all`), so locks and other domains can't be reached. See `ALLOWED_SERVICES` in `api/ha.js`.
- **The alarm can now be disarmed from this app.** If your alarm panel has a code, the app asks for it on the keypad every time and never stores it. If Alarmo is set to not require a code, anyone holding `APP_KEY` can disarm it, so keep the key private and consider requiring a code in Alarmo.
- If you think your key or token has leaked, revoke the token in Home Assistant, create a new one and change `APP_KEY` in Vercel, then redeploy.

## Troubleshooting

| Message / symptom | Likely cause |
|---|---|
| "Open with ?key=… to connect" | This device hasn't been given the key yet. Open the full `?key=` link once |
| "App key is wrong" | The key in the link doesn't exactly match `APP_KEY`, or the redeploy hasn't finished |
| "Home Assistant rejected the token" | `HA_TOKEN` is wrong, expired or revoked |
| "Can't reach Home Assistant" | Wrong `NABU_CASA_URL`, or Home Assistant / remote access is offline |
| "Server setup incomplete" | One of the three environment variables is missing. Add it and redeploy |
| Rooms appear as "Lights", "Switches"… | Devices aren't assigned to areas, or the token can't read areas |
| Alarm tile missing | No `alarm_control_panel.*` entity is visible to your token. Alarmo creates one per area plus a master |
| "Invalid alarm code provided" | Wrong code. Alarmo codes are numeric; text codes can't be typed on the keypad |
| A room is missing or shows the wrong things | Rooms are controlled by `ROOMS` in `app.js`. Each rule matches the area name and lists regexes for the entities to show. Adjust the regexes to match your entity names |
| Garage door doesn't appear | Check `coverClasses` in `app.js`, or that the door is exposed as a `cover.*` entity in Home Assistant |
| D-pad does nothing | No Samsung `remote.*` entity. See [TV remote](#samsung-tv-remote) |
| App icon doesn't show | Check `https://YOUR-PROJECT.vercel.app/icon-96.png` loads, then remove and re-add the web app on the glasses |

## Disclaimer

An independent hobby project. Not affiliated with or endorsed by Meta, Home Assistant / Nabu Casa, Samsung or Vercel. Use at your own risk: you're responsible for the security of your own home setup.


## Choosing what each room shows

`app.js` has a `ROOMS` list (and `HIDE_EVERYWHERE` for devices to hide in every room). A rule can hide a room entirely, or restrict it to a whitelist of entities (matched against entity ID + friendly name), in the order listed. Rooms with no rule show lights, switches, covers, climate and alarm entities as normal. Buttons, helper toggles and sensors only appear in rooms whose rule lists them. The Living Room rule also adds an **All Lights** tile that switches its lights together.

## Device Location

Home has a **Device Location** category with one tile per tracked device (`DEVICES` in `app.js`). Pressing a tile shows only the room that device is in, taken from its ESPresence / iBeacon sensor. Each device is found by matching part of its iBeacon UUID. If the wrong entity is picked, add `entity: 'sensor.your_entity_id'` to that device. The TV Remote tile is hidden by default (`showTv: false`).

## "Not allowed" or "Proxy is out of date"

The alarm and garage door need the current `api/ha.js`. Older copies of the proxy only allowed lights and switches, so alarm and cover calls are refused with a bare "Not allowed". After editing, redeploy to Vercel (commit and push, or run `vercel --prod`). The current proxy returns the exact reason a call was blocked.

## Name changes and wall-switch routing

- `NAME_OVERRIDES` in `app.js` renames entities (the ratGDO door and light show as "Garage Door" and "Garage Light").
- `ONOFF_VIA` makes a light's on/off go to a wall switch while brightness still goes to the light. It is set up for Living Room Back Right, and the Living Room "All Lights" tile follows the same rule. Add `entity: 'switch.your_id'` to pin the wall switch if it isn't found automatically.

## Custom rooms, flood lights and temperature sensors

- `CUSTOM_ROOMS` in `app.js` builds tiles from entity IDs you pick: **Computer Room** (Computer Light switch plus a Light Override toggle window, shown nowhere else) and **Floodlights** (Zone 1, with a status/brightness screen and Turn Off / Turn On buttons).
- `CLIMATE_EXTRAS` adds the Outside Temp Sensor and Livingroom Temp Sensor under the Climate tile. Tapping one opens a window with its name and temperature.
- Temperature sensors and non-hallway thermostats show Fahrenheit with one decimal place (for example `72.0°F`). The hallway thermostat keeps its original format.
