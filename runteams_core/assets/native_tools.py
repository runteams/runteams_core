"""Pinned offline executables. An asset can select tools, never add trust roots."""
import hashlib

RELEASE = 'b6.1.1'
# eugeneware/ffmpeg-static release asset digests. Compressed and installed bytes.
PAYLOADS = {
    'ffmpeg@b6.1.1': {
        'darwin-arm64': (
            (19246198, '8923876afa8db5585022d7860ec7e589af192f441c56793971276d450ed3bbfa'),
            (45568216, 'a90e3db6a3fd35f6074b013f948b1aa45b31c6375489d39e572bea3f18336584'),
        ),
        'darwin-x86_64': (
            (25296431, '929b375c1182d956c51f7ac25e0b2b0411fb01f6f407aa15c9758efeb4242106'),
            (78862176, 'ebdddc936f61e14049a2d4b549a412b8a40deeff6540e58a9f2a2da9e6b18894'),
        ),
        'win32-x86_64': (
            (29581307, '8883a3dffbd0a16cf4ef95206ea05283f78908dbfb118f73c83f4951dcc06d77'),
            (82797568, '04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00'),
        ),
        'linux-x86_64': (
            (29354986, 'bfe8a8fc511530457b528c48d77b5737527b504a3797a9bc4866aeca69c2dffa'),
            (79826272, 'e7e7fb30477f717e6f55f9180a70386c62677ef8a4d4d1a5d948f4098aa3eb99'),
        ),
        'linux-arm64': (
            (25568691, '754a678672298bc68156adff58aa7385a592c2b30b1d0ae8750c45c915c4bac0'),
            (51134160, '6bb182d0d75d23028db82e9e4f723ca69b853d055698486e6984ddb2c06fb8ce'),
        ),
    },
    'ffprobe@b6.1.1': {
        'darwin-arm64': (
            (19207077, 'd986a8ec7b030899fe66a8a288ed809a3543338705a3ce178cfb85869c5d80be'),
            (45528808, 'bb2db6f5d8cef919da12fbf592119a987202a8c060a886f3cab091f9cab90b64'),
        ),
        'darwin-x86_64': (
            (25239438, 'd4da574d6e2e197bd259b47d69cf262df9e312af24ad960444f6d806d3d4c186'),
            (78780408, 'fa3add0ce901f7241abe0dfc0155d958fc834aca3f8ce61f87cc712ae669c1e0'),
        ),
        'win32-x86_64': (
            (29521644, 'f309e6223ad89d2fe54bccd420a7709b66fd27540674e92309578ed491a43c8d'),
            (82668032, '3a7e2dc003dc2cd1472827e4c7c4f056ae1ae0ae7c5bbc580c99b49827351ba4'),
        ),
        'linux-x86_64': (
            (29276839, '25d9b6ccb05e3d9de9e04e31e2506d8dd7f9f0418981965ac6df12e8d3afd067'),
            (79665792, '4f231a1960d83e403d08f7971e271707bec278a9ae18e21b8b5b03186668450d'),
        ),
        'linux-arm64': (
            (25493573, '2ab6aba60ee84412dff9188720703376cb4e7aaf7e0b5e43aa8249f2acae5bf8'),
            (50994160, 'd17ae9b4c297d48e2521ba14e417bb0537c6ff77c584cdbcd6bb0d8d0307a2e8'),
        ),
    },
}


def path(pin, platform):
    return f'native-tools/{pin}/{platform}.gz'


def checked_payload(pin, platform, files):
    payload = files.get(path(pin, platform))
    size, digest = PAYLOADS[pin][platform][0]
    if not payload or len(payload) != size or hashlib.sha256(payload).hexdigest() != digest:
        raise ValueError(f'资产缺少 {pin} 的 {platform} 版本，或工具文件校验失败。请重新导入匹配的资产包。')
    return payload


def validate_bundle(asset, files):
    supported = None
    for pin in asset.get('native_tools', []):
        available = {key for key in PAYLOADS[pin] if path(pin, key) in files}
        for key in available:
            checked_payload(pin, key, files)
        supported = available if supported is None else supported & available
    if supported == set():
        raise ValueError('资产声明的工具缺少可在同一平台使用的完整文件。')
