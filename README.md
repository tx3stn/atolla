<!-- markdownlint-disable MD033 -->
<p align="center">
 <img src="./atolla_app/res/logo.svg" alt="logo" width="200" />
 <h1 align="center">atolla</h1>
</p>

<p align="center">
  <em>beautiful Jellyfin music player for android and ios with an offline first playback experience</em>
</p>

## TOC

* [Features](#features)
* [Screenshots](#screenshots)
  * [player](#player)
  * [home tab](#home-tab)
  * [artist view](#artist-view)
  * [players tab](#players-tab)
  * [library](#library)
  * [album](#album)
  * [search & settings](#search--settings)
* [Installing](#installing)
  * [Android](#android)
  * [iOS](#ios)
  * [cli](#cli)
* [Integrations](#integrations)
* [Why?](#why)
* [What atolla does differently](#what-atolla-does-differently)
* [Feature Requests](#feature-requests)
* [Bug Reports](#bug-reports)
* [Contributing](#contributing)

## Features

* seamless offline experience, everything that works online also works offline (search, scrobbling, playlist creation and editing, mixes)
* synchronised multi room audio playback
* gapless playback
* integrations with: [AudioMuse AI](https://github.com/NeptuneHub/AudioMuse-AI), [Lidarr](https://lidarr.audio/), [atolla-stats](https://github.com/tx3stn/atolla-stats), [Playback Reporting](https://github.com/tx3stn/jellyfin-plugin-playbackreporting),
* lyrics search
* dynamic colour palettes generated from album artwork
* local waveform generation for fancy progress bars
* image focussed UI featuring prominent artwork & artist logos
* playlist creation & editing

## Screenshots

### player

<p align="center">
 <img src="https://github.com/user-attachments/assets/455bb9ba-295f-4ada-877f-b79751a07e80" alt="player and play queue" width="720" />
</p>

* color palettes generated from album art.
* track waveform progress bar
* artist logo front and center

### home tab

<p align="center">
 <img src="https://github.com/user-attachments/assets/de2775a7-4313-48cb-8634-e8176cf32cf0" alt="home tab" width="720" />
</p>

* albums released on this day
* recently added
* recently played
* various mixes
* upcoming releases (requires Lidarr)

### artist view

<p align="center">
 <img src="https://github.com/user-attachments/assets/0378f215-4934-45a2-ac83-dee77fab96b3" alt="artist view" width="720" />
</p>

* artist most played tracks
* genre pills that link to the genre view (including offline)
* artist bios in modal

### players tab

<p align="center">
 <img src="https://github.com/user-attachments/assets/0bd3c75a-23ca-4533-a3e4-d75326ce0b4e" alt="artist view" width="720" />
</p>

* pair new players
* select the controller

### library

<p align="center">
 <img src="https://github.com/user-attachments/assets/8c5165c0-6b27-4e03-b126-cae5e29d78b5" alt="library" width="720" />
</p>

* genre playlists that work online and offline
* genre tags on artists and albums online and offline

### album

<p align="center">
 <img src="https://github.com/user-attachments/assets/6f17601c-0ba7-4935-8bef-614e5a226a42" alt="album" width="720" />
</p>

* audio file quality badges on albums
* genre pills that link to the genre view (including offline)
* album bios in modal

### search & settings

<p align="center">
 <img src="https://github.com/user-attachments/assets/af78b99c-67cc-4a4f-943e-f583ad74cf87" alt="search and settings" width="720" />
</p>

* search that works online and offline
* caching and download config

## Installing

You can download the relevant files from the [GitHub release](https://github.com/tx3stn/atolla/releases/tag/latest).
More release options will be coming in the future.

### Android

Install via [Obtainium](https://github.com/ImranR98/Obtainium)

### iOS

There is currently no App store release, but you can install with your sideloader of choice:

* [SideStore](https://sidestore.io)
* [AltStore](https://altstore.io)
* [Sideloadly](https://sideloadly.io)

### cli

There are two ways to configure the headless player:

* as an always on daemon running as a service
* as a user installed cli you can run when needed

#### always on daemon

To set up a player that's always on (like a Raspberry Pi etc) run the install script which will install everythign and set up a systemd service.

```
curl -fsSL https://raw.githubusercontent.com/tx3stn/atolla/refs/heads/main/atolla_headless/install.sh | sudo bash
```

> [!NOTE]
> The cli requires [GStreamer](https://gstreamer.freedesktop.org/) so the installer will
> also fetch the required packages.

#### user install

1. Download the cli from [GitHub Releases](https://github.com/tx3stn/atolla/releases/latest) and put the binary on your system PATH.
2. Install [GStreamer](https://gstreamer.freedesktop.org/download/)
3. Run `atolla init --name <player>` to create the config.
4. Run `atolla pair` to create the pairing code to pair with the app.
5. Run `atolla run` to start the headless player.

For more details about the setup heck the [cli guide](./atolla_headless/README.md).

## Integrations

Integrations can be enabled on the settings tab.

### [AudioMuse-AI](https://github.com/NeptuneHub/AudioMuse-AI)

* DCLAP text search
* Instant mixes from your search results
* Custom for you mix

### [atolla-stats](https://github.com/tx3stn/atolla-stats)

A [listenbrainz](https://listenbrainz.org/) API compatible self hosted scrobble service.

Currently the integration only records the scrobbles, but more functionality
to bring your playback data into the app is coming soon...

Whilst this integration isn't required, it's **very** much recommended.

### [Lidarr](https://lidarr.audio/)

View upcoming releases on your home tab.

### Playback Reporting

Capture your playback data with the Jellyfin Playback Reporting plugin.

> [!WARNING]
> It currently requires my fork of the playback reporting plugin <https://github.com/tx3stn/jellyfin-plugin-playbackreporting>
>
> I raised [a PR to add support for recording offline playback](https://github.com/jellyfin/jellyfin-plugin-playbackreporting/pull/145) a couple of months ago which is pending review. To align with atolla's "offline as a first class citizen" approach we need that functionality in place.

## Why?

I switched from Plex to Jellyfin several years ago, but could never find a
Jellyfin music player as good as Plexamp.
So I built my own.
This is the music app I want to use.

However, there are a few things I'd like to stress that this app isn't:

### It's not a comprehensive Jellyfin music management solution

The focus is on the listening experience not managing the data on your server.
There will always be some functionality that's available in Jellyfin but not in
the app as it's not a good fit, and that's fine.

### It's not a feature compatible alternative to Plexamp

I'm not trying to build "Plexamp for Jellyfin", I'm trying to build a great
music player for Jellyfin, so there will be some things that Plexamp does that
atolla doesn't, and some things atolla does that Plexamp doesn't.

## What atolla does differently

### Seamless offline mode

Offline mode works just likes online mode so the app is always consistent to use.
It's not relegated to it's own non searchable tab like Plexamp where most of the
app becomes unusable without data.
Offline mode is (and will always be) a first class citizen.

Actions that require the connection to work (like playlist creation or editing)
get queued until you next have a connection. You can create a playlist fully offline
whenever you want, and have it auto sync the next time you connect to your server.

When you download a playlist, the playlist tracks will show up in the library
artists, albums and genres views for an experience truly on par with online mode.

You can search your downloaded data. You'll get results for only the things you
have downloaded.

Library mixes like "shuffle library" and "random album" all work offline.

### Artist logos

This is such a tiny thing but it's honestly one of my favourite things Jellyfin
supports that Plex doesn't.

Everyone wants to see the unreadable logos of their most listened to black metal
bands prominently displayed in their music apps right?

## Feature Requests

**Got something you'd like to see?**

Create a new 'feature request' issue.

**Like an idea someone else has requested?**

Add a reaction to the request (thumbs up/plus 1/whatever). Don't add a comment to it just saying +1, nobody likes those.

## Bug Reports

Something broken or not working as expected?

Please fill in a bug report and complete all of the details requested to ensure
it can be properly investigated.

## Contributing

See [CONTRIBUTING.md](/.github/CONTRIBUTING.md) for details on building and developing.

## Migrating from Plexamp?

If you are migrating from Plexamp and want to sync all of your playlists you might
like [plex2pl](https://github.com/tx3stn/plex2pl), which can create Jellyfin
native versions of all of your playlists.
