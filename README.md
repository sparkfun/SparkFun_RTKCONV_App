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
| `engine/rtklib/` | The RTKLIB 2.5.1 (rtklibexplorer) files that the converter needs |
| `scripts/` | Build scripts |
| `tests/` | Tests against files converted with PyRTKLIB |

Seven things in `engine/rtklib/` differ from RTKLIB 2.5.1:

- `convrnx.c` keeps the GLONASS frequency numbers found in the first pass, as the PyRTKLIB window does. GLONASS carrier phase is then written before the first ephemeris arrives.
- `rtklib.h` has longer header text fields. A long agency name overwrote the receiver number.
- `rcv/nvs.c` reads the `-TADJ` option. A spelling mistake meant that it was ignored.
- `rcv/binex.c` has `-GALINAV` and `-GALFNAV` the right way round. Each one selected the other type of Galileo ephemeris.
- `rcv/novatel.c` keeps the right signals for the `-GL2S`, `-CL7D` and `-CL6I` options. `-GL2S` removed all GPS L2 signals, `-CL7D` removed BeiDou B1I and `-CL6I` removed BeiDou B2.
- `rcv/unicore.c` keeps the right signals for the `-GL2S`, `-GL2P` and `-CL7D` options. `-GL2S` and `-GL2P` removed all GPS L2 signals and `-CL7D` removed BeiDou B1I. The decoder labels L2P(Y) as 2W and B2b as 7P, so those are the signals that `-GL2P` and `-CL7D` keep.
- `rcv/septentrio.c` checks the satellite number of SBAS long term corrections before using it.

The engine is built for 6 frequencies per satellite plus 3 extra signals, as RTKLIB's own RTKCONV and PyRTKLIB are. To change it, set `NFREQ` in `scripts/build-engine.sh`.

## Build

The workflow in `.github/workflows/build-and-deploy.yml` runs when you publish a release, or when you start it by hand from the Actions tab. It:

1. compiles RTKLIB to WebAssembly,
2. compresses the converter and packs it, with the HTML, CSS and JavaScript, into one `index.html`,
3. puts that page in `SparkFun_RTKCONV_App.zip`,
4. runs the tests,
5. publishes the page to GitHub Pages.

When you publish a release, it also attaches the Zip file to it.

The version in the App's footer comes from `version` in `package.json`. Change it before each release, and use the same number with a `v` in front as the release tag, such as `v1.1.0`. If they don't match, the build stops and nothing is published.

To try a branch before a release, start `.github/workflows/non-release-build.yml` from the Actions tab and choose the branch. It builds and tests the App without publishing it. The App is a Zip file under **Artifacts** on the page of that run, for 7 days.

To set it up, open the repository's **Settings > Pages** and set **Source** to **GitHub Actions**.
Then open **Settings > Environments > github-pages** and, under **Deployment branches and tags**, add a tag rule with the name pattern `*`. Without that rule, GitHub refuses to publish the page from a release.

To build on your own computer (Linux, macOS or WSL), install [Emscripten](https://emscripten.org) 7.0.5 and Node.js 22 or later, then:

```
npm run build:engine
npm run build
npm test
```

Open `dist/site/index.html` in a browser.

## License

BSD 2-Clause, the license of RTKLIB. See [LICENSE.md](LICENSE.md). RTKLIB is copyright (c) 2007-2020 T. Takasu, with changes by the rtklibexplorer contributors.
