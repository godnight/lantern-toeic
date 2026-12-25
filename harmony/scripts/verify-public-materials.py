#!/usr/bin/env python3
"""Compare compiled HAP material bytes with a separately pinned staging manifest."""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import tempfile
import unicodedata
import zipfile
import zlib
import xml.etree.ElementTree as ET


SHA256 = re.compile(r'[0-9a-f]{64}')
AIGC_FIELDS = ('Label', 'ContentProducer', 'ProduceID', 'ReservedCode1', 'ContentPropagator', 'PropagateID', 'ReservedCode2')
MAX_MANIFEST = 16 * 1024**2
MAX_ENTRIES = 65535
MAX_HAP = 2 * 1024**3
CHUNK = 1024**2
REQUIRED = {
    'resources/rawfile/web/index.html',
    'resources/base/media/app_icon.png',
    'resources/base/media/start_window_icon.png',
}
SCOPE = 'HAP resources/rawfile and resources/<qualifier>/media members; signature and release approval are separate.'

# This exact user choice is a build-input decision, not a rights verification.
ORIGINAL_BRANDING_REVIEW = {
    'content': {'status': 'approved-evidence-matched'},
    'branding': {
        'status': 'user-selected-original',
        'rightsEvidence': 'unavailable',
        'rightsVerified': False,
        'decision': {
            'path': 'docs/reviews/branding-20261207/user-choice.json',
            'sha256': '62d947764cfd38d2a40fc1880617dd714aec947fc333bd14c49ee6c51bd5b761',
        },
        'files': [
            {'path': 'resources/base/media/app_icon.png', 'bytes': 61877,
             'sha256': '39b0955e69d36cc36453165b5be18cc50641c2d043b7f92039778362c4156dc9'},
            {'path': 'resources/base/media/start_window_icon.png', 'bytes': 92898,
             'sha256': 'b4a4b686612841343de74a8606497b1dc157a2c812d0133d523303b0bd082ce7'},
            {'path': 'resources/rawfile/web/icons/login-approved.png', 'bytes': 1358501,
             'sha256': '5940264ed74770f44a0849ce1a647819276a7073f6ae50da39693e294301ce58'},
        ],
    },
    'allMaterialsRightsVerified': False,
}


# Keep the prior decision verifiable. This exact later review changes only the
# formal desktop PNG, and records the single-layer limitation truthfully.
FORMAL_ICON_BRANDING_REVIEW = json.loads(json.dumps(ORIGINAL_BRANDING_REVIEW))
FORMAL_ICON_BRANDING_REVIEW['branding'].update({
    'decision': {
        'path': 'docs/reviews/branding-20261210/size-adaptation.json',
        'sha256': '56d780bd52255119ca2539ad7e48efe56ab0da9e2c0bd72147949fd210e24f11',
    },
    'basedOn': dict(ORIGINAL_BRANDING_REVIEW['branding']['decision']),
    'adaptation': {'scope': 'formal-harmony-desktop-size-only', 'width': 1024,
                   'height': 1024, 'layers': 1, 'layeredIconVerified': False,
                   'bakedCornersRetained': True, 'startupUnchanged': True},
})
FORMAL_ICON_BRANDING_REVIEW['branding']['files'][0] = {
    'path': 'resources/base/media/app_icon.png', 'bytes': 982477,
    'sha256': '528eed2bd731ef3bea9d33b56f6444a0273ce5b46251741c7508fd0e62957aad',
}

# The vector composition is a separate source. Its three slots must contain
# the exact raster export and cannot inherit the earlier generation records.
LIGHTHOUSE_BRANDING_REVIEW = {
    'content': {'status': 'approved-evidence-matched'},
    'branding': {
        'status': 'user-selected-lighthouse',
        'rightsEvidence': 'unavailable',
        'rightsVerified': False,
        'decision': {
            'path': 'art/branding/lighthouse-20261222/user-choice.json',
            'sha256': '74c5ae8cb0b50719198691930a8f558b820f83401a3e50b7c499482611950285',
        },
        'files': [
            {'path': row['path'], 'bytes': 234488,
             'sha256': 'd4e88e32681dbcc6e3b2d900002c37aeb7b385e99dcb17132ba4f64c9db736b3'}
            for row in ORIGINAL_BRANDING_REVIEW['branding']['files']
        ],
    },
    'allMaterialsRightsVerified': False,
}


def material_review(manifest, expected):
    if 'materialReview' not in manifest:
        return None
    review = manifest['materialReview']
    # Canonical JSON comparison also distinguishes false from numeric zero.
    if (manifest['channel'] != 'public-release' or
            json.dumps(review, sort_keys=True, separators=(',', ':')) not in {
                json.dumps(accepted, sort_keys=True, separators=(',', ':'))
                for accepted in (ORIGINAL_BRANDING_REVIEW, FORMAL_ICON_BRANDING_REVIEW, LIGHTHOUSE_BRANDING_REVIEW)}):
        raise ValueError('unsupported materialReview')
    if review == LIGHTHOUSE_BRANDING_REVIEW:
        files = review['branding']['files']
        names = [row['path'] for row in files]
        if any(expected.get(row['path']) != row for row in files):
            raise ValueError('materialReview lighthouse files must be exact')
        if any(isinstance(item, dict) and item.get('path') in names
               for field in ('derivations', 'unresolved') for item in manifest.get('aiMetadata', {}).get(field, [])):
            raise ValueError('unexpected lighthouse image metadata')
        return review
    for row in review['branding']['files']:
        if expected.get(row['path']) != row:
            matches = [d for d in manifest.get('aiMetadata', {}).get('derivations', [])
                       if d.get('path') == row['path'] and d.get('originalSha256') == row['sha256']
                       and d.get('originalBytes') == row['bytes'] and d.get('mime') == 'image/png']
            if len(matches) != 1 or expected.get(row['path']) != {k: matches[0][k] for k in ('path', 'bytes', 'sha256')}:
                raise ValueError('materialReview branding does not match manifest files')
    return review


def unique_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError('duplicate manifest key')
        result[key] = value
    return result


def path_parts(name):
    if not isinstance(name, str) or not name or '\\' in name or ':' in name:
        raise ValueError('invalid member path')
    parts = name.split('/')
    if (len(name) > 4096 or any(ord(c) < 32 or ord(c) == 127 for c in name)
            or any(not p or p in ('.', '..') or p.endswith((' ', '.')) for p in parts)
            or unicodedata.normalize('NFC', name) != name):
        raise ValueError('unsafe or noncanonical member path')
    return parts


def covered(parts):
    p = [s.casefold() for s in parts]
    return (p[0] == 'resources' and len(p) >= 2 and
            (p[1] in ('rawfile', 'media') or len(p) >= 3 and p[2] in ('media', 'rawfile')))


def read_manifest(path, pin, allow_test):
    if not SHA256.fullmatch(pin):
        raise ValueError('expected a lowercase manifest SHA-256')
    with path.open('rb') as stream:
        data = stream.read(MAX_MANIFEST + 1)
    if len(data) > MAX_MANIFEST or hashlib.sha256(data).hexdigest() != pin:
        raise ValueError('external manifest length or SHA-256 mismatch')
    manifest = json.loads(data.decode('utf-8'), object_pairs_hook=unique_object)
    if (not isinstance(manifest, dict) or not {'schemaVersion', 'channel', 'readyForRelease', 'files'}.issubset(manifest)
            or set(manifest) - {'schemaVersion', 'channel', 'readyForRelease', 'files', 'materialReview', 'aiMetadata', 'themePolicy'}
            or type(manifest['schemaVersion']) is not int or manifest['schemaVersion'] != 1
            or manifest['readyForRelease'] is not False):
        raise ValueError('unsupported staging manifest')
    channel = manifest['channel']
    if channel != 'public-release' and not (allow_test and channel == 'isolated-build-test'):
        raise ValueError('manifest channel does not qualify for this check')
    rows = manifest['files']
    if not isinstance(rows, list) or len(rows) > MAX_ENTRIES:
        raise ValueError('invalid manifest file list')
    expected = {}
    for row in rows:
        if not isinstance(row, dict) or set(row) != {'path', 'bytes', 'sha256'}:
            raise ValueError('invalid manifest file record')
        name = row['path']
        parts = path_parts(name)
        if len(parts) < 4 or parts[:3] not in (['resources', 'rawfile', 'web'], ['resources', 'base', 'media']):
            raise ValueError('unsupported staging material path')
        if (name in expected or type(row['bytes']) is not int or not 0 <= row['bytes'] <= MAX_HAP
                or not isinstance(row['sha256'], str) or not SHA256.fullmatch(row['sha256'])):
            raise ValueError('invalid or duplicate staging material')
        expected[name] = row
    if not REQUIRED.issubset(expected):
        raise ValueError('staging manifest lacks web entry or native icons')
    if 'themePolicy' in manifest:
        if channel != 'public-release' or manifest['themePolicy'] != 'whale-themes-only':
            raise ValueError('unsupported theme policy or channel')
        roots = ('resources/rawfile/web/images/', 'resources/rawfile/web/design-r1/', 'resources/rawfile/web/phase2-theme/')
        scenes = sorted(name for name in expected if name.casefold().startswith(roots))
        if (len(scenes) != 26 or hashlib.sha256('\n'.join(scenes).encode('utf-8')).hexdigest() !=
                '12ea4fbfe2f6f2feeeaf34277c5bc7a8610d73597ac8c91b8f821f0593614daa'):
            raise ValueError('unexpected public theme scene inventory')
    derivatives = {}
    if 'aiMetadata' in manifest:
        receipt = manifest['aiMetadata']
        if (channel != 'public-release' or not isinstance(receipt, dict) or receipt.get('schemaVersion') != 1
                or receipt.get('kind') != 'exact-ai-metadata-derivations' or receipt.get('c2paSignaturesRevalidated') is not False
                or not isinstance(receipt.get('derivations'), list) or not isinstance(receipt.get('unresolved'), list)):
            raise ValueError('invalid AI derivation receipt')
        for row in receipt['derivations']:
            if (not isinstance(row, dict) or not isinstance(row.get('path'), str) or row['path'] in derivatives
                    or expected.get(row.get('path')) != {k: row.get(k) for k in ('path', 'bytes', 'sha256')}
                    or not isinstance(row.get('originalSha256'), str) or not SHA256.fullmatch(row['originalSha256'])
                    or type(row.get('originalBytes')) is not int or row['originalBytes'] <= 0
                    or row.get('mime') not in ('image/png', 'image/webp', 'audio/mpeg', 'audio/wav')):
                raise ValueError('invalid AI derived member')
            if row['mime'] == 'image/webp' and not (row['path'].startswith('resources/rawfile/web/')
                                                    and row['path'].endswith('.webp')):
                raise ValueError('invalid WebP derivation path')
            aigc = row.get('metadata')
            if (not isinstance(aigc, dict) or set(aigc) != set(AIGC_FIELDS) or aigc['Label'] != '1'
                    or any(not isinstance(aigc[k], str) or len(aigc[k]) > 2048 or any(ord(c) < 32 for c in aigc[k]) for k in AIGC_FIELDS)
                    or any(not aigc[k] for k in ('ContentProducer', 'ProduceID', 'ContentPropagator', 'PropagateID'))):
                raise ValueError('invalid AIGC fields')
            derivatives[row['path']] = row
    return channel, expected, material_review(manifest, expected), derivatives


def webp_chunk(data, at, name):
    if at + 8 > len(data) or data[at:at+4] != name:
        raise ValueError('missing or unexpected WebP chunk')
    size = int.from_bytes(data[at+4:at+8], 'little')
    end = at + 8 + size
    padded = end + (size & 1)
    if padded > len(data) or (size & 1 and data[end] != 0):
        raise ValueError('truncated or incorrectly padded WebP chunk')
    return data[at+8:end], padded


def webp_xmp(metadata):
    # The single VP8 source has no pre-existing XMP. Require the entire new
    # packet, including field order and escaping, so no extra labels can hide.
    if not isinstance(metadata, dict) or set(metadata) != set(AIGC_FIELDS):
        raise ValueError('invalid WebP AIGC fields')
    value = json.dumps({k: metadata[k] for k in AIGC_FIELDS}, ensure_ascii=False, separators=(',', ':'))
    escaped = (value.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;')
               .replace('"', '&quot;').replace("'", '&apos;'))
    return ('<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">'
            '<rdf:Description rdf:about="" xmlns:TC260="http://www.tc260.org.cn/ns/AIGC/1.0/" TC260:AIGC="'
            + escaped + '"/></rdf:RDF></x:xmpmeta>').encode('utf-8')


def verify_labelled_webp(data, row):
    if data[:4] != b'RIFF' or data[8:12] != b'WEBP' or int.from_bytes(data[4:8], 'little') + 8 != len(data):
        raise ValueError('invalid labelled WebP')
    view = memoryview(data)
    canvas, start = webp_chunk(view, 12, b'VP8X')
    frame, end = webp_chunk(view, start, b'VP8 ')
    xmp, final = webp_chunk(view, end, b'XMP ')
    if final != len(data):
        raise ValueError('unexpected bytes after WebP XMP')
    if len(frame) <= 10 or frame[0] & 1 or frame[3:6] != b'\x9d\x01\x2a':
        raise ValueError('invalid WebP VP8 key frame')
    width = int.from_bytes(frame[6:8], 'little')
    height = int.from_bytes(frame[8:10], 'little')
    if (not 0 < width <= 0x3fff or not 0 < height <= 0x3fff
            or len(canvas) != 10 or canvas[:4] != b'\x04\0\0\0'
            or int.from_bytes(canvas[4:7], 'little') != width - 1
            or int.from_bytes(canvas[7:10], 'little') != height - 1):
        raise ValueError('invalid WebP canvas or dimensions')
    if xmp != webp_xmp(row.get('metadata')):
        raise ValueError('WebP XMP AIGC metadata differs')
    # Hash the original VP8 chunk (including its header and padding) and
    # reconstruct the simple RIFF container without copying the frame.
    chunk = view[start:end]
    original = hashlib.sha256(b'RIFF' + (4 + len(chunk)).to_bytes(4, 'little') + b'WEBP')
    original.update(chunk)
    if (row['invariants'] != {'nonXmpChunksSha256': hashlib.sha256(chunk).hexdigest()}
            or row.get('originalBytes') != len(chunk) + 12 or row.get('originalSha256') != original.hexdigest()):
        raise ValueError('WebP payload invariant differs')


def verify_derivative(data, row):
    """Check the current payload against the separately pinned transformation receipt."""
    invariant = row.get('invariants')
    if not isinstance(invariant, dict): raise ValueError('missing payload preservation invariant')
    if row['mime'] == 'image/webp':
        return verify_labelled_webp(data, row)
    labels = []
    if row['mime'] == 'audio/mpeg':
        if len(data) < 10 or data[:3] != b'ID3' or data[3] not in (3, 4) or data[4:6] != b'\0\0' or any(b > 127 for b in data[6:10]):
            raise ValueError('unsupported labelled MP3')
        end = 10 + sum(n << shift for n, shift in zip(data[6:10], (21, 14, 7, 0)))
        if end > len(data): raise ValueError('truncated MP3 metadata')
        at = 10
        while at < end and data[at] != 0:
            if at+10 > end or not re.fullmatch(b'[A-Z0-9]{4}', data[at:at+4]): raise ValueError('invalid MP3 frame header')
            if data[3] == 4 and any(n > 127 for n in data[at+4:at+8]): raise ValueError('invalid MP3 frame size')
            size = int.from_bytes(data[at+4:at+8], 'big') if data[3] == 3 else sum(n << shift for n, shift in zip(data[at+4:at+8], (21, 14, 7, 0)))
            body = data[at+10:at+10+size]
            if at+10+size > end:
                raise ValueError('invalid MP3 frame')
            if data[at:at+4] == b'TXXX' and body:
                if body[0] in (0, 3):
                    pair = body[1:].decode('utf-8' if body[0] == 3 else 'latin1').split('\0', 1)
                elif body[0] == 1:
                    pair = body[1:].decode('utf-16').split('\0', 1)
                else:
                    pair = []
                if len(pair) == 2 and pair[0] == 'AIGC':
                    labels.append(json.loads(pair[1].lstrip('\ufeff')))
            at += 10 + size
        if any(data[at:end]): raise ValueError('invalid MP3 padding')
        if hashlib.sha256(data[end:]).hexdigest() != invariant.get('mpegPayloadSha256'):
            raise ValueError('MPEG payload invariant differs')
    elif row['mime'] == 'audio/wav':
        if data[:4] != b'RIFF' or data[8:12] != b'WAVE' or int.from_bytes(data[4:8], 'little')+8 != len(data):
            raise ValueError('invalid labelled WAV')
        at, chunks = 12, []
        while at < len(data):
            size = int.from_bytes(data[at+4:at+8], 'little'); end = at+8+size+(size % 2)
            if end > len(data): raise ValueError('invalid WAV chunk')
            if data[at:at+4] == b'AIGC': labels.append(json.loads(data[at+8:at+8+size]))
            else: chunks.append(data[at:end])
            at = end
        if hashlib.sha256(b''.join(chunks)).hexdigest() != invariant.get('nonAigcChunksSha256'):
            raise ValueError('WAV payload invariant differs')
    else:
        if data[:8] != b'\x89PNG\r\n\x1a\n': raise ValueError('invalid labelled PNG')
        at, chunks = 8, []
        while at < len(data):
            size = int.from_bytes(data[at:at+4], 'big'); end = at+size+12
            if end > len(data) or zlib.crc32(data[at+4:end-4]) != int.from_bytes(data[end-4:end], 'big'):
                raise ValueError('invalid PNG chunk')
            body = data[at+8:end-4]
            if data[at+4:at+8] == b'iTXt' and body.startswith(b'XML:com.adobe.xmp\0'):
                parts = body.split(b'\0', 5)
                if len(parts) != 6 or parts[1:3] != [b'', b'']: raise ValueError('unsupported XMP')
                xml = ET.fromstring(parts[5])
                for node in xml.iter():
                    value = node.attrib.get('{http://www.tc260.org.cn/ns/AIGC/1.0/}AIGC')
                    if value is not None: labels.append(json.loads(value))
            else: chunks.append(data[at:end])
            at = end
        if (hashlib.sha256(b''.join(chunks)).hexdigest() != invariant.get('nonXmpChunksSha256')
                or invariant.get('c2paChunksPreserved') is not True or invariant.get('c2paSignatureRevalidated') is not False):
            raise ValueError('PNG payload invariant differs')
    if labels != [row['metadata']]: raise ValueError('file AIGC metadata differs')


def archive_files(archive):
    if len(archive.infolist()) > MAX_ENTRIES:
        raise ValueError('too many archive members')
    names, dirs, entries = {}, set(), {}
    for member in archive.infolist():
        # ZipInfo.filename may silently truncate at NUL or rewrite backslashes.
        raw = member.orig_filename
        name = raw.removesuffix('/')
        parts = path_parts(name)
        kind = stat.S_IFMT(member.external_attr >> 16)
        directory = raw.endswith('/')
        if (kind not in (0, stat.S_IFREG, stat.S_IFDIR) or member.flag_bits & 1
                or kind == stat.S_IFDIR and not directory or directory and (member.file_size or kind == stat.S_IFREG)
                or member.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED)):
            raise ValueError('unsupported ZIP member type or encoding')
        # Check that the local header also describes this exact central member,
        # including for an entry whose payload is outside the material audit.
        with archive.open(member):
            pass
        if name in entries or name in dirs:
            raise ValueError('duplicate archive member: ' + name)
        prefix = ''
        for i, part in enumerate(parts):
            prefix = prefix + '/' + part if prefix else part
            folded = prefix.casefold()
            prior = names.get(folded)
            is_dir = i < len(parts) - 1 or directory
            if prior is not None and prior != (prefix, is_dir):
                raise ValueError('archive member alias or file/directory collision: ' + prefix)
            names[folded] = (prefix, is_dir)
        if directory:
            dirs.add(name)
        else:
            entries[name] = member
    return entries


def stream_content(source, size, destination=None):
    count, digest = 0, hashlib.sha256()
    while chunk := source.read(CHUNK):
        count += len(chunk)
        if count > size:
            raise ValueError('content exceeds declared size')
        digest.update(chunk)
        if destination is not None:
            destination.write(chunk)
    if count != size:
        raise ValueError('content length mismatch')
    return digest.hexdigest()


def check_members(archive, files, expected, derivatives=None):
    actual = {name for name in files if covered(name.split('/'))}
    if actual != expected.keys():
        missing, extra = sorted(set(expected) - actual), sorted(actual - set(expected))
        raise ValueError(f'material set mismatch (missing: {missing[:4]}, unexpected: {extra[:4]})')
    for name, row in expected.items():
        info = files[name]
        if info.file_size != row['bytes']:
            raise ValueError('material size mismatch: ' + name)
        with archive.open(info) as source:
            derivative = (derivatives or {}).get(name)
            if derivative:
                if row['bytes'] > 64 * 1024**2: raise ValueError('labelled media exceeds verification bound')
                data = source.read(row['bytes']+1)
                digest = hashlib.sha256(data).hexdigest()
                verify_derivative(data, derivative)
            else:
                digest = stream_content(source, row['bytes'])
            if digest != row['sha256']:
                raise ValueError('material SHA-256 mismatch: ' + name)


def module_entries(files):
    return [name for name in files if PurePosixPath(name).suffix.casefold() in {'.hap', '.hsp', '.har', '.app'}]


def metadata(archive, files, name):
    member = files.get(name)
    if member is None or not 0 < member.file_size <= 1024**2:
        raise ValueError('missing or oversized ' + name)
    value = json.loads(archive.read(member).decode('utf-8'), object_pairs_hook=unique_object)
    if not isinstance(value, dict):
        raise ValueError('invalid ' + name)
    return value


def app_entry(archive, files):
    info = metadata(archive, files, 'pack.info')
    summary = info.get('summary')
    modules = summary.get('modules') if isinstance(summary, dict) else None
    packages = info.get('packages')
    if not all(isinstance(items, list) and len(items) == 1 and isinstance(items[0], dict)
               for items in (modules, packages)):
        raise ValueError('expected one declared entry package and module')
    distro = modules[0].get('distro')
    package = packages[0]
    if (not isinstance(distro, dict) or distro.get('moduleType') != 'entry'
            or not isinstance(distro.get('moduleName'), str) or not distro['moduleName']
            or package.get('moduleType') != 'entry' or not isinstance(package.get('name'), str)
            or not re.fullmatch(r'[A-Za-z0-9_-]+', package['name'])):
        raise ValueError('invalid entry package or module declaration')
    filename = package['name'] + '.hap'
    if module_entries(files) != [filename]:
        raise ValueError('pack.info disagrees with the packaged HAP set')
    return files[filename], distro['moduleName']


def verify_entry_module(archive, files, expected_name=None):
    module = metadata(archive, files, 'module.json').get('module')
    if (not isinstance(module, dict) or module.get('type') != 'entry'
            or not isinstance(module.get('name'), str) or not module['name']
            or expected_name is not None and module['name'] != expected_name):
        raise ValueError('HAP entry module identity mismatch')


def verify(artifact, manifest, manifest_sha256, allow_test_fixture=False):
    channel, expected, review, derivatives = read_manifest(manifest, manifest_sha256, allow_test_fixture)
    suffix = artifact.suffix.lower()
    if suffix not in {'.app', '.hap'}:
        raise ValueError('expected a HAP or an App Pack')
    with artifact.open('rb') as source:
        initial = os.fstat(source.fileno())
        artifact_hash = stream_content(source, initial.st_size)
        source.seek(0)
        with zipfile.ZipFile(source) as outer:
            files = archive_files(outer)
            modules = module_entries(files)
            if suffix == '.app':
                member, module_name = app_entry(outer, files)
                if any(covered(name.split('/')) for name in files):
                    raise ValueError('unexpected loose App Pack materials')
                if not 0 < member.file_size <= MAX_HAP:
                    raise ValueError('invalid nested HAP size')
                with tempfile.TemporaryFile() as nested:
                    with outer.open(member) as entry:
                        hap_hash = stream_content(entry, member.file_size, nested)
                    nested.seek(0)
                    with zipfile.ZipFile(nested) as hap:
                        contents = archive_files(hap)
                        if module_entries(contents):
                            raise ValueError('unexpected nested module inside HAP')
                        verify_entry_module(hap, contents, module_name)
                        check_members(hap, contents, expected, derivatives)
            else:
                if modules:
                    raise ValueError('unexpected nested module inside HAP')
                verify_entry_module(outer, files)
                hap_hash = artifact_hash
                check_members(outer, files, expected, derivatives)
        final = os.fstat(source.fileno())
        if (initial.st_size, initial.st_mtime_ns) != (final.st_size, final.st_mtime_ns):
            raise ValueError('artifact changed during verification')
    result = {'status': 'PASS', 'channel': channel, 'artifact': artifact.name, 'artifactSha256': artifact_hash,
            'hapSha256': hap_hash, 'manifestSha256': manifest_sha256, 'verifiedFiles': len(expected),
            'verifiedBytes': sum(row['bytes'] for row in expected.values()), 'readyForRelease': False, 'scope': SCOPE}
    if review is not None:
        result['materialReview'] = review
    if derivatives:
        result['aiMetadataVerifiedFiles'] = len(derivatives)
    return result


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument('artifact', type=Path)
    cli.add_argument('--manifest', type=Path, required=True, help='external staging manifest')
    cli.add_argument('--manifest-sha256', required=True, help='previously pinned SHA-256 of the manifest')
    cli.add_argument('--allow-test-fixture', action='store_true')
    cli.add_argument('--report', type=Path, help='optional new JSON report path')
    args = cli.parse_args()
    try:
        report = verify(args.artifact, args.manifest, args.manifest_sha256, args.allow_test_fixture)
    except (ValueError, OSError, zipfile.BadZipFile, RuntimeError, EOFError, zlib.error) as error:
        report = {'status': 'FAIL', 'reason': str(error), 'readyForRelease': False, 'scope': SCOPE}
    output = json.dumps(report, ensure_ascii=True, indent=2) + '\n'
    if args.report:
        try:
            with args.report.open('x', encoding='utf-8') as stream:
                stream.write(output)
        except OSError as error:
            cli.exit(2, f'Could not create a new report: {error}\n')
    print(output, end='')
    return 0 if report['status'] == 'PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
