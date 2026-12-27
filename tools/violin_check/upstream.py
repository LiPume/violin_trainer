"""Isolated source cache for the two upstream algorithms. Downloads only on explicit setup."""
from hashlib import sha256
from pathlib import Path
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
DEPS = HERE / ".deps"
SOURCES = {
    "tarsos": "JorenSix/TarsosDSP/28d3f6b1b7ec7f4bc81166d22f94225c05684dcf",  # v2.6.0
    "parangonar": "sildater/parangonar/a60b97ce62f5cc3ec3d61dc1172aeac7c0d0a2a8",
}
PITCH = "tarsos/core/src/main/java/be/tarsos/dsp/pitch/"
FILES = {
    PITCH + "PitchDetector.java": "1e6c1253ab15f5e52de330d406fbaf629c712c425e511bd4b511749309321ada",
    PITCH + "PitchDetectionResult.java": "46c066821e14818fbd9fdd4a333596dbdd049e0bf64fe27b6d83a41deda69db7",
    PITCH + "McLeodPitchMethod.java": "5fd0550dcc2ef24df562bfdf0ce91811d266e92bb465d653965babdf6950326b",
    PITCH + "Yin.java": "5b7fb79fc701ea345e79987dc86d64f8dda1c57798394dd4bfcf8bd4e9a52b90",
    "tarsos/LICENSE": "3972dc9744f6499f0f9b2dbf76696f2ae7ad8af9b23dde66d6af86c9dfb36986",
    "parangonar/parangonar/decorators.py": "c9f1a068daf7ae863a23b508766ffd347720f2f023c884ce568101c2c7373b26",
    "parangonar/parangonar/dp/metrics.py": "d30e7e6328fec072d4f260f0b5e8478915b3ca795f07f59750fd5d912c3bdf57",
    "parangonar/parangonar/dp/nwtw.py": "ff2f358821680a654cda463cb117f9f2ec54c2394bb0db380d6492b39e97aa91",
    "parangonar/LICENSE": "4604ae18b620205da8cdea8e67c44d3fd7e44f3f83f38fb6e7a7d121e088ef45",
}


def check(fetch=False):
    for name, digest in FILES.items():
        target = DEPS / name
        if target.exists():
            data = target.read_bytes()
        elif fetch:
            project, path = name.split("/", 1)
            url = f"https://raw.githubusercontent.com/{SOURCES[project]}/{path}"
            with urlopen(url, timeout=30) as response:
                data = response.read()
        else:
            raise SystemExit(f"Missing {name}. Run python {HERE / 'upstream.py'} first.")
        if sha256(data).hexdigest() != digest:
            raise SystemExit(f"Upstream source mismatch: {name}")
        if not target.exists():
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_bytes(data)


if __name__ == "__main__":
    check(fetch=True)
    print("Verified TarsosDSP and Parangonar source files and licenses.")
