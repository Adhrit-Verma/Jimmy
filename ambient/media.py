"""What is really playing, from Windows itself (D77): the system media session every player
reports to (Spotify, a browser tab, VLC). Read only. Jimmy once said "verified music is playing"
over a paused Spotify; now a request to play something is checked here before "done".

ponytail: PowerShell reads it (~1 s, only when asked), so no new package to ship. If it's ever
needed often, winrt-Windows.Media.Control does the same in-process."""
from __future__ import annotations

import subprocess

_PS = r"""
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$M=[Windows.Media.Control.GlobalSystemMediaTransportControlsSessionManager,Windows.Media.Control,ContentType=WindowsRuntime]
$as=([System.WindowsRuntimeSystemExtensions].GetMethods()|?{$_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'})[0]
function Aw($o,$t){$k=$as.MakeGenericMethod($t).Invoke($null,@($o));[void]$k.Wait(4000);$k.Result}
[Console]::OutputEncoding=[Text.Encoding]::UTF8
foreach($s in (Aw ($M::RequestAsync()) $M).GetSessions()){
 $p=Aw ($s.TryGetMediaPropertiesAsync()) ([Windows.Media.Control.GlobalSystemMediaTransportControlsSessionMediaProperties])
 "$($s.SourceAppUserModelId)`t$($s.GetPlaybackInfo().PlaybackStatus)`t$($p.Title)`t$($p.Artist)"}
"""


def now_playing() -> list[dict]:
    """[{app, status, title, artist}] of every player Windows knows; [] if none or unreadable."""
    try:
        out = subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", _PS], capture_output=True,
                             timeout=12, creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)).stdout.decode("utf-8", "replace")
    except (OSError, subprocess.SubprocessError):
        return []
    rows = [line.split("\t") for line in out.splitlines() if line.count("\t") == 3]
    app = lambda a: a.split("!")[-1].split("\\")[-1].removesuffix(".exe")  # noqa: E731
    return [{"app": app(a), "status": s.lower(), "title": t, "artist": r} for a, s, t, r in rows]


def line(rows: list[dict]) -> str:
    """For the model and the user: one line per player."""
    return "\n".join(f"{r['app']}: {r['status']}" + (f", “{r['title']}”" if r["title"] else "")
                     + (f" by {r['artist']}" if r["artist"] else "") for r in rows) or "No player reports anything to Windows."


if __name__ == "__main__":
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    print(line(now_playing()))
