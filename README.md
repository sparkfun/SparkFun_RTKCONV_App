# SparkFun RTKCONV App

Convert raw GNSS receiver data and RTCM logs to RINEX, in your web browser. The App has the same options as the RTKCONV window of [PyRTKLIB](https://github.com/PaulZC/PyRTKLIB) and [RTKLIB](https://github.com/rtklibexplorer/RTKLIB). There is nothing to install.

**Open the App: https://sparkfun.github.io/SparkFun_RTKCONV_App/**

## Your data stays private

> **This App does not retain a copy of your original GNSS data. Your data is not passed to or shared with SparkFun. It is not possible to access the data you provide using any publicly-accessible method. The Zip file output is passed to you alone as a download.**

This is how the App makes that true:

- The conversion runs inside the web page, on your own computer. There is no server, so your file is never uploaded.
- The page tells the browser to block every network connection it could make (the `connect-src 'none'` Content Security Policy). The block covers the converter too.
- Your file is read directly from your disk. When the Zip file has been handed to you, the converter is shut down and its memory is freed.
- The App uses no cookies, browser storage or analytics, and writes nothing about your data to the browser console.
- The GitHub Actions workflow only builds the App from this source code. It never sees user data.

GitHub Pages hosts the page. Like any web host, GitHub sees that a browser loaded the page, but not the files you convert.

## Use

1. Drop your log on the page, or choose it.
2. Check the **Format**. *Auto* reads the start of the file and finds the format from the contents. If it doesn't recognize the contents, it uses the file extension.
3. For an RTCM or RT17 log, set **Approx. log start**. These logs don't hold the full date, so a wrong start gives RINEX files with the wrong date. **File date** fills in the date of the file. The App highlights this setting until you change it.
4. Press **Convert**. The Zip file goes to your downloads.

| Format | Extensions that *Auto* recognizes |
|---|---|
| RTCM 3 | `.rtcm3` `.rtcm` `.rtc` `.rt3` |
| RTCM 2 | `.rtcm2` |
| u-blox UBX | `.ubx` |
| Septentrio SBF | `.sbf` `.26_` (any year) |
| Unicore | `.unc` |
| NovAtel OEM | `.gps` |
| Swift Navigation SBP | `.sbp` |
| Hemisphere | `.bin` |
| SkyTraq | `.stq` |
| Javad | `.jps` |
| NVS BINR | `.nvs` |
| BINEX | `.bnx` `.binex` |
| Trimble RT17 | `.rt17` |
| RINEX | `.obs` `.rnx` `.nav` `.26o` `.26n` (any year) |

- **Several files** can be converted separately, or as parts of one log. The parts are joined in file name order.
- **Output Directory** is a folder inside the Zip file.
- **Unit** splits the output into periods. Put time keywords in the output names, such as `log_%Y%m%d%h.obs`, or each period replaces the one before it.
- **Time Adjust** in Options moves each epoch to the nearest multiple of 1.0s or 0.1s, and corrects the observations to match. It is RTKLIB's `-TADJ` receiver option, and works for u-blox and NVS logs only. Use 0.1s for logs faster than 1 Hz.
- **Diagnostics** in Options sets what goes in the log file. See [Not working?](#not-working)
- **Save settings** in Options downloads your settings, because the App stores nothing. **Load settings** reads them back. It also reads the `rtkconv.json` file from PyRTKLIB.

The App needs a current version of Chrome, Edge, Firefox or Safari. To use it offline, [download `SparkFun_RTKCONV_App.zip`](https://github.com/sparkfun/SparkFun_RTKCONV_App/releases/latest/download/SparkFun_RTKCONV_App.zip) from the latest release, unzip it and open `index.html`.

## Not working?

The Zip file holds a log file, such as `rover.log`. It lists the format, the settings, the result, and the errors and warnings from RTKLIB. For more detail, set **Diagnostics** in Options to *All messages* and convert again. If a conversion gives no RINEX files, you still get a Zip file with the log file in it.

If a log doesn't convert as you expect, please [open an issue](https://github.com/sparkfun/SparkFun_RTKCONV_App/issues). Issues are public, so don't attach a log that you want to keep private. That includes the App's log file, which can hold file names, station details and the receiver's position.

## How it works

RTKLIB's own C code, the code that PyRTKLIB was ported from, is compiled to WebAssembly. A day of 30 second RTCM 3 data converts in a few seconds.

| Folder | Contents |
|---|---|
| `src/` | The page (`index.html`, `style.css`, `app.js`, `logo.png`), the converter (`converter.js`, `worker.js`) and the Zip writer (`zip.js`) |
| `engine/app.c` | The interface between JavaScript and RTKLIB |
| `engine/detect.c` | Finds the format of a log from its contents, with RTKLIB's decoders |
| `engine/rtklib/` | The RTKLIB 2.5.1 (rtklibexplorer) files that the converter needs, with later fixes |
| `scripts/` | Build scripts |
| `tests/` | Tests against files converted with PyRTKLIB |

Seven things in `engine/rtklib/` differ from RTKLIB 2.5.1:

- `convrnx.c` keeps the GLONASS frequency numbers found in the first pass, as the PyRTKLIB window does. GLONASS carrier phase is then written before the first ephemeris arrives.
- `rtklib.h` has longer header text fields. A long agency name overwrote the receiver number.
- `rcv/nvs.c` reads the `-TADJ` option. A spelling mistake meant that it was ignored.
- `rcv/binex.c` has `-GALINAV` and `-GALFNAV` the right way round. Each one selected the other type of Galileo ephemeris.
- `rcv/novatel.c` keeps the right signals for the `-GL2S`, `-CL7D` and `-CL6I` options. `-GL2S` removed all GPS L2 signals, `-CL7D` removed BeiDou B1I and `-CL6I` removed BeiDou B2.
- `rcv/unicore.c` keeps the right signals for the `-GL2S`, `-GL2P` and `-CL7D` options. `-GL2S` and `-GL2P` removed all GPS L2 signals and `-CL7D` removed BeiDou B1I. The decoder labels L2P(Y) as 2W and B2b as 7P, so those are the signals that `-GL2P` and `-CL7D` keep. RTKLIB has since corrected `-GL2S` and `-GL2P` in the same way.
- `rcv/septentrio.c` checks the satellite number of SBAS long term corrections before using it.

It also includes fixes made in rtklibexplorer's RTKLIB after version 2.5.1 or proposed there in pull requests.

The engine is built for 6 frequencies per satellite plus 3 extra signals, as RTKLIB's own RTKCONV and PyRTKLIB are. To change it, set `NFREQ` in `scripts/build-engine.sh`.

## Build

The App can be built on a computer, or by GitHub Actions in this repository or a fork of it. Both give one `index.html` that holds the whole App, and `SparkFun_RTKCONV_App.zip`, which holds that page with the README and license.

### On a computer

Building needs Linux, macOS or WSL, with [Emscripten](https://emscripten.org) 7.0.5 and [Node.js](https://nodejs.org) 22 or later. There are no npm packages to install.

```
npm run build:engine
npm run build
npm test
```

1. `build:engine` compiles RTKLIB to WebAssembly, in `build/`. It is only needed the first time, and after a change in `engine/`.
2. `build` compresses the converter and packs it, with the HTML, CSS and JavaScript, into `dist/site/index.html`. It also makes `dist/SparkFun_RTKCONV_App.zip`.
3. `test` runs the tests.

To try the App, open `dist/site/index.html` in a browser.

### With GitHub Actions

| Workflow | Runs | Result |
|---|---|---|
| `build-and-deploy.yml` | When a release is published, or by hand | Builds and tests the App, then publishes it to GitHub Pages. A release also gets the Zip file attached to it. |
| `non-release-build.yml` | By hand, on any branch | Builds and tests the App without publishing it. The App is under **Artifacts** on the page of the workflow run, for 7 days. |

To run a workflow by hand, open the **Actions** tab, select the workflow, then select **Run workflow** and a branch. When `build-and-deploy.yml` is run by hand, it only publishes from the `main` branch.

### Publishing from a fork

A fork needs these settings once:

1. In the **Actions** tab, enable workflows. GitHub turns them off in new forks.
2. In **Settings > Pages**, set **Source** to **GitHub Actions**.
3. In **Settings > Environments > github-pages**, under **Deployment branches and tags**, add a tag rule with the name pattern `*`. Without it, GitHub refuses to publish the page from a release.

The App is then published at `https://<owner>.github.io/<repository>/`. The links to the App and to the Zip file in this README point to SparkFun's copy, so change them in a fork.

### Making a release

1. Set `version` in `package.json`. The App shows it in the footer.
2. Publish a release with the same number as its tag, with a `v` in front. For version `1.2.0`, the tag is `v1.2.0`.

If the tag and the version don't match, the build stops and nothing is published.

## Thanks

The C code that does the conversion is not ours. It comes from rtklibexplorer's fork of RTKLIB, which is built on the original RTKLIB by T. Takasu. This App would not exist without their work. Our sincere thanks go to:

- **rtklibexplorer and contributors**, for [RTKLIB 2.5.1](https://github.com/rtklibexplorer/RTKLIB), the source of the C code in `engine/rtklib/`
- **T. Takasu**, for the original [RTKLIB](https://github.com/tomojitakasu/RTKLIB)

## License

BSD 2-Clause, the license of RTKLIB. See [LICENSE.md](LICENSE.md). RTKLIB is copyright (c) 2007-2020 T. Takasu, with changes by the rtklibexplorer contributors.
