"""Bundle local ffmpeg-static release files into an SDK source archive."""
import argparse
from pathlib import Path

from runteams_core.assets.native_tools import PAYLOADS, RELEASE, checked_payload, path
from runteams_core.authoring.creator_contracts import canonical, compile_source, strict_json
from runteams_core.authoring.source.creator_source_archive import inspect_file, pack


def bundle(files, entries, pins, platforms, directory):
    files = dict(files)
    project = strict_json(files['project.json'])['entrypoints']
    for entry in entries:
        if entry not in project['employees'] + project.get('pipelines', []):
            raise ValueError(f'Unknown asset entry {entry}')
        asset = strict_json(files[entry])
        asset['native_tools'] = sorted(set(asset.get('native_tools', [])) | set(pins))
        files[entry] = canonical(asset)
    for pin in pins:
        tool = pin.split('@')[0]
        for platform in platforms:
            if platform not in PAYLOADS[pin]:
                raise ValueError(f'Unsupported platform {platform}')
            distro = platform.replace('x86_64', 'x64')
            files[path(pin, platform)] = (directory / f'{tool}-{distro}.gz').read_bytes()
            checked_payload(pin, platform, files)
            for suffix in ('LICENSE', 'README'):
                files[f'native-tools/{pin}/{platform}.{suffix}'] = (directory / f'{distro}.{suffix}').read_bytes()
        files[f'native-tools/{pin}/origin.txt'] = (
            f'https://github.com/eugeneware/ffmpeg-static/releases/tag/{RELEASE}\n'.encode())
    compile_source(files)
    return pack(files)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source', type=Path)
    parser.add_argument('destination', type=Path)
    parser.add_argument('--directory', type=Path, required=True)
    parser.add_argument('--entry', action='append', required=True)
    parser.add_argument('--tool', choices=sorted(PAYLOADS), action='append', required=True)
    parser.add_argument('--platform', action='append', required=True)
    args = parser.parse_args()
    archive = bundle(inspect_file(args.source), args.entry, args.tool, args.platform, args.directory)
    with args.destination.open('xb') as target:
        target.write(archive)


if __name__ == '__main__':
    main()
