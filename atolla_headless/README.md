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
