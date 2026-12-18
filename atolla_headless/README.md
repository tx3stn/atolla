# `atolla_headless`

Valdi module to build the `atolla` CLI which uses some code from other atolla
modules, so things like queueing and playback don't need to be duplicated.

## schema

The [json schema](https://json-schema.org/) of the config file for the atolla
CLI is defined in [schema.json](./schema.json).

## choosing an install

Use the service install for a player that's always on, like a Raspberry Pi. atolla runs in the background as its own `atolla` account and starts with the computer.

Use the user install on a desktop or laptop. atolla runs as you, in a terminal, until you stop it.

### service install

Run the installer on the player:

```sh
curl -fsSL https://raw.githubusercontent.com/tx3stn/atolla/refs/heads/main/atolla_headless/install.sh | sudo bash
```

Run atolla commands as the `atolla` account, for example `sudo -u atolla atolla pair`. Plain `sudo` also works, but it leaves files owned by root that the service can't write to.

### user install

1. Install GStreamer.

   Debian and Ubuntu:

   ```sh
   sudo apt install gstreamer1.0-alsa gstreamer1.0-plugins-base gstreamer1.0-plugins-good libgstreamer1.0-0
   ```

   Arch:

   ```sh
   sudo pacman -S --needed gst-plugins-base gst-plugins-base-libs gst-plugins-good gstreamer
   ```

   macOS: install the runtime package from [gstreamer.freedesktop.org](https://gstreamer.freedesktop.org/download/).

2. Download `atolla-linux-amd64`, `atolla-linux-arm64` or `atolla-macos-arm64` from the [latest release](https://github.com/tx3stn/atolla/releases/latest). Rename it to `atolla`, make it executable and put it somewhere on your PATH.

3. Create your config, pair a phone and start the player:

   ```sh
   atolla init --name Desk
   atolla pair
   atolla run
   ```

   The player runs until you stop it with Ctrl+C.

## pairing a phone

`atolla pair` prints the player's url and a pairing code.
In the app, go to players, tap add a player and enter both.

The code lasts 5 minutes. Run `atolla pair` again for a new code.

To remove a paired device, run `atolla pair --forget <id>`.
To remove them all and get a new code, run `atolla pair --reset`.

On a service install, run these as the `atolla` account, for example `sudo -u atolla atolla pair --reset`.

## security

### your media server login

The player never gets your media server password or the app's own login.
When you add a player, the app asks your media server for a new token for that player, under the player's name, and sends it over.
If a player is lost or compromised, you can revoke that one token on your media server and the app stays signed in.

The player keeps the token in memory and never writes it to disk.
It turns off crash dumps when it starts, so a crash can't write it out either.
A restarted player has no token until the app sends it a fresh one, which it does the next time it connects.
The player's logs name the account a token belongs to, never the token.

### pairing and requests

`atolla pair` makes an 8 digit code.
The app and the player use it to agree on a shared secret with [CPace](https://datatracker.ietf.org/doc/draft-irtf-cfrg-cpace/), a password authenticated key exchange (PAKE).
The code is never sent over the network, and someone watching the exchange can't work it out from what they see.
Before the player saves the pairing, each side proves to the other that it used the same code.

Guessing is limited. An address that gets the code wrong three times has to wait before it can try again, and ten wrong guesses from any address cancel the code until you run `atolla pair` again.

The shared secret is never sent either. The app signs every request with it, along with a timestamp and a random value used only once, so the player refuses requests from anything it hasn't paired with and won't accept a recorded request sent again.
Requests that carry something private are also encrypted with it (XChaCha20-Poly1305).
That covers the media server token, playback commands and the key speakers use to join a group.

The full details are in the [control API spec](../atolla_sync/openapi.yaml).

The player saves each paired phone's secret in its data directory, so pairing survives a restart.
It creates that directory so only its own account can read it, and won't start if other accounts can.

### recommendations

Use the service install for a player that's always on.
It runs atolla as its own `atolla` account, which can't log in, and systemd limits what that account can do: it can only write to its own data and cache directories, can't see anyone's home directory and can only open sound devices.
If you write your own service, the unit in [install.sh](./install.sh) is a good starting point.
A user install runs as you, so the player can reach everything your account can.

Use https for your media server. `atolla` encrypts the token on its way from the app to the player, but the app and the player both send their tokens with every request to the media server.

## troubleshooting

### no sound

The `default` output lets GStreamer choose where audio goes.
When none of its choices work, the player keeps running and plays nothing, and the log shows an `output warned` line.
This might happen on a fresh service install on a Raspberry Pi.

List the available audio outputs:

```sh
atolla outputs
```

The first two lines are always `default` and `none` (silent), the rest are real outputs.
Set one, restart the player and play something. If you still hear nothing, try the next one.

```sh
atolla config --audio-device "bcm2835 Headphones"
```

On a service install, run these as the `atolla` account and restart the service after each change:

```sh
sudo -u atolla atolla outputs
sudo -u atolla atolla config --audio-device "bcm2835 Headphones"
sudo systemctl restart atolla
```

## uninstalling

For a user install, delete the `atolla` binary and these directories:

- Linux:
  - `~/.config/atolla`
  - `~/.local/share/atolla`
  - `~/.cache/atolla`
- macOS:
  - `~/Library/Application Support/atolla`
  - `~/Library/Caches/atolla`

For a service install on Linux:

```sh
sudo systemctl disable --now atolla
sudo rm /etc/systemd/system/atolla.service /usr/local/bin/atolla
sudo rm -r /etc/atolla /var/lib/atolla /var/cache/atolla
sudo userdel atolla
```

GStreamer stays installed. Remove it if nothing else needs it.
