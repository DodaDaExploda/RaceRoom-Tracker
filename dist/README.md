# Published plugin binary

Place the Release build of `SimHubLapTimer.Plugin.dll` in this folder before tagging a release.

Build from `plugin/SimHubLapTimer.Plugin.csproj` in Visual Studio with **Release** selected, then copy:

```text
plugin/bin/Release/SimHubLapTimer.Plugin.dll
```

to this folder. The `.pdb` is optional but useful for diagnosing crashes.

This repository intentionally does not store bot tokens, Discord IDs, database IDs, or Worker URLs in the compiled plugin. Users enter their own Worker URL and one-time link token in the SimHub plugin settings.
