# LMP Auth Extension

Browser extension for Chrome, Edge, Opera, Brave, Yandex, Firefox, and Zen that automates private YouTube sign-in for [Lite Music Player (LMP)](https://github.com/paralax034/LMP).

## Install

### Chromium (Chrome / Edge / Opera / Brave / Yandex)
1. Download and unpack the extension (or click **Download LMP Auth Extension** inside LMP).
2. Open your browser's extensions page (`chrome://extensions/`, `edge://extensions/`, or `opera://extensions/`).
3. Enable **Developer mode**, click **Load unpacked**, and select the extracted folder.
4. LMP Auth settings open automatically — enable **Allow in Incognito** (or **Allow in InPrivate**).

### Firefox / Zen
1. Open `about:debugging` → **This Firefox** → **Load Temporary Add-on...** and pick `manifest.json`.
2. LMP Auth settings open automatically inside `about:addons` — allow YouTube/LMP access and enable **Run in Private Windows**.

## Usage
1. In LMP, open **Settings → Sign In** and click **Sign in via Browser** (or click the **LMP Auth** toolbar icon in any browser).
2. Sign into Google in the private window that opens.
3. The extension freezes the session, sends it to LMP, and closes the private window automatically.