import hashlib
import importlib.util
import io
import json
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
import warnings
import zipfile


SCRIPT = Path(__file__).resolve().parents[1] / 'harmony/scripts/verify-public-materials.py'
spec = importlib.util.spec_from_file_location('verify_public_materials', SCRIPT)
materials = importlib.util.module_from_spec(spec)
spec.loader.exec_module(materials)
INDEX = 'resources/rawfile/web/index.html'
CSS = 'resources/rawfile/web/assets/demo.css'
ICON = 'resources/base/media/app_icon.png'
SPLASH = 'resources/base/media/start_window_icon.png'
DATA = {INDEX: b'<html>fixture</html>', CSS: b'.a{}', ICON: b'icon', SPLASH: b'splash'}
MODULE = b'{"module":{"name":"entry","type":"entry"}}'
PACK = {'summary': {'modules': [{'distro': {'moduleName': 'entry', 'moduleType': 'entry'}}]},
        'packages': [{'name': 'entry-default', 'moduleType': 'entry'}]}
sha = lambda value: hashlib.sha256(value).hexdigest()


def webp(*chunks):
    body = b'WEBP' + b''.join(chunks)
    return b'RIFF' + len(body).to_bytes(4, 'little') + body


def riff_chunk(tag, body):
    return tag + len(body).to_bytes(4, 'little') + body + b'\0' * (len(body) % 2)


def zipped(entries):
    stream = io.BytesIO()
    with warnings.catch_warnings():
        warnings.simplefilter('ignore', UserWarning)
        with zipfile.ZipFile(stream, 'w', zipfile.ZIP_DEFLATED) as archive:
            for name, data in entries:
                archive.writestr(name, data)
    return stream.getvalue()


class PublicHapMaterialTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.hap = self.root / 'release.hap'
        self.app = self.root / 'release.app'
        self.manifest = self.root / 'manifest.json'
        self.rows = [{'path': path, 'bytes': len(value), 'sha256': sha(value)} for path, value in DATA.items()]
        self.document = dict(schemaVersion=1, channel='isolated-build-test', readyForRelease=False, files=self.rows)
        self.write_manifest()
        self.base = list(DATA.items()) + [('module.json', MODULE), ('resources/rawfile/empty/', b'')]
        self.make_hap(self.base)

    def write_manifest(self):
        data = json.dumps(self.document).encode()
        self.manifest.write_bytes(data)
        self.pin = sha(data)

    def make_hap(self, entries):
        self.hap.write_bytes(zipped(entries))
        self.app.write_bytes(zipped([('pack.info', json.dumps(PACK).encode()), ('entry-default.hap', self.hap.read_bytes())]))

    def check(self, artifact, fixture=True):
        return materials.verify(artifact, self.manifest, self.pin, fixture)

    def test_single_hap_and_app_report_identical_materials_and_nested_hap(self):
        for artifact in (self.hap, self.app):
            with self.subTest(artifact=artifact.name):
                result = self.check(artifact)
                self.assertEqual(result['status'], 'PASS')
                self.assertEqual(result['artifactSha256'], sha(artifact.read_bytes()))
                self.assertEqual(result['hapSha256'], sha(self.hap.read_bytes()))
                self.assertEqual(result['manifestSha256'], self.pin)
                self.assertEqual(result['verifiedFiles'], 4)
                self.assertEqual(result['verifiedBytes'], sum(map(len, DATA.values())))
                self.assertFalse(result['readyForRelease'])
        self.document['channel'] = 'public-release'
        self.write_manifest()
        self.assertEqual(self.check(self.app, fixture=False)['channel'], 'public-release')

    def test_public_whale_policy_requires_the_complete_case_sensitive_26_path_set(self):
        inventory = json.loads((SCRIPT.parents[2] / 'content/harmony-theme-scenes.json').read_bytes())
        scenes = ['resources/rawfile/web' + row['url'] for row in inventory['images']
                  if row['url'].startswith('/images/whale-')]
        self.assertEqual(len(scenes), 26)
        data = {**DATA, **{path: b'scene fixture' for path in reversed(scenes)}}
        self.make_hap([*data.items(), ('module.json', MODULE)])
        rows = [{'path': name, 'bytes': len(value), 'sha256': sha(value)} for name, value in data.items()]
        self.document.update(channel='public-release', themePolicy='whale-themes-only', files=rows)
        self.write_manifest()
        self.assertEqual(self.check(self.hap, fixture=False)['verifiedFiles'], len(data))
        for change in [
            dict(channel='isolated-build-test'), dict(themePolicy='unknown'), dict(themePolicy=None),
            dict(files=rows[:-1]),
            dict(files=[*rows[:-1], dict(rows[-1], path=scenes[0].upper().replace('RESOURCES/RAWFILE/WEB/', 'resources/rawfile/web/'))]),
            *[dict(files=[*rows, dict(rows[-1], path='resources/rawfile/web/' + extra)])
              for extra in ('design-r1/silk-home.webp', 'phase2-theme/unlisted.png', 'Images/excess.webp')],
        ]:
            original = self.document
            self.document = {**original, **change}
            self.write_manifest()
            with self.assertRaisesRegex(ValueError, 'theme'):
                self.check(self.hap)
            self.document = original

    def test_lighthouse_uses_exact_vector_export_for_each_slot_and_no_inherited_ai_metadata(self):
        review = json.loads(json.dumps(materials.LIGHTHOUSE_BRANDING_REVIEW))
        decision = review['branding']['decision']
        choice = (SCRIPT.parents[2] / decision['path']).read_bytes()
        self.assertEqual(sha(choice), decision['sha256'])
        png = (SCRIPT.parents[2] / json.loads(choice)['render']['path']).read_bytes()
        names = [row['path'] for row in review['branding']['files']]
        self.assertEqual(names, [ICON, SPLASH, 'resources/rawfile/web/icons/login-approved.png'])
        data = {**DATA, **{name: png for name in names}}
        self.make_hap([*data.items(), ('module.json', MODULE)])
        rows = [{'path': name, 'bytes': len(value), 'sha256': sha(value)} for name, value in data.items()]
        self.document.update(channel='public-release', materialReview=review, files=rows)
        self.write_manifest()
        self.assertEqual(self.check(self.app, fixture=False)['materialReview'], review)
        for name in names:
            self.document['files'] = [dict(row, sha256='0' * 64) if row['path'] == name else row for row in rows]
            self.write_manifest()
            with self.assertRaisesRegex(ValueError, 'lighthouse'):
                self.check(self.app, fixture=False)
            self.document['files'] = rows
            self.document['aiMetadata'] = dict(schemaVersion=1, kind='exact-ai-metadata-derivations',
                                               c2paSignaturesRevalidated=False, derivations=[], unresolved=[{'path': name}])
            self.write_manifest()
            with self.assertRaisesRegex(ValueError, 'lighthouse'):
                self.check(self.app, fixture=False)
            del self.document['aiMetadata']
        decision['sha256'] = '0'*64
        self.write_manifest()
        with self.assertRaisesRegex(ValueError, 'materialReview'):
            self.check(self.hap, fixture=False)

    def original_branding_fixture(self):
        root = SCRIPT.parents[2]
        rows = [
            (ICON, 'harmony/AppScope/resources/base/media/app_icon.png', 61877,
             '39b0955e69d36cc36453165b5be18cc50641c2d043b7f92039778362c4156dc9'),
            (SPLASH, 'harmony/AppScope/resources/base/media/start_window_icon.png', 92898,
             'b4a4b686612841343de74a8606497b1dc157a2c812d0133d523303b0bd082ce7'),
            ('resources/rawfile/web/icons/login-approved.png', 'public/icons/login-approved.png', 1358501,
             '5940264ed74770f44a0849ce1a647819276a7073f6ae50da39693e294301ce58'),
        ]
        data = {INDEX: DATA[INDEX], CSS: DATA[CSS]}
        for target, source, size, digest in rows:
            value = (root/source).read_bytes()
            self.assertEqual((len(value), sha(value)), (size, digest))
            data[target] = value
        self.rows = [{'path': path, 'bytes': len(value), 'sha256': sha(value)} for path, value in data.items()]
        self.review = {
            'content': {'status': 'approved-evidence-matched'},
            'branding': {
                'status': 'user-selected-original', 'rightsEvidence': 'unavailable', 'rightsVerified': False,
                'decision': {'path': 'docs/reviews/branding-20261207/user-choice.json',
                             'sha256': '62d947764cfd38d2a40fc1880617dd714aec947fc333bd14c49ee6c51bd5b761'},
                'files': [{'path': target, 'bytes': size, 'sha256': digest} for target, _, size, digest in rows],
            },
            'allMaterialsRightsVerified': False,
        }
        self.document = dict(schemaVersion=1, channel='public-release', readyForRelease=False,
                             files=self.rows, materialReview=self.review)
        self.write_manifest()
        self.make_hap([*data.items(), ('module.json', MODULE)])

    def test_original_branding_review_is_exactly_reported_without_rights_claim(self):
        self.original_branding_fixture()
        for artifact in (self.hap, self.app):
            result = self.check(artifact, fixture=False)
            self.assertEqual(result['status'], 'PASS')
            self.assertEqual(result['materialReview'], self.review)
            self.assertFalse(result['materialReview']['allMaterialsRightsVerified'])
            self.assertFalse(result['readyForRelease'])
            self.assertEqual(result['verifiedFiles'], 5)

    def test_original_branding_review_rejects_false_approval_changed_identity_and_unknown_fields(self):
        self.original_branding_fixture()
        original = json.dumps(self.review)
        changes = [
            lambda r: r.update(allMaterialsRightsVerified=True),
            lambda r: r.update(allMaterialsRightsVerified=0),
            lambda r: r.update(extra='unrecognized'),
            lambda r: r['content'].update(status='pending'),
            lambda r: r['branding'].update(rightsVerified=True),
            lambda r: r['branding'].update(rightsEvidence='verified'),
            lambda r: r['branding']['decision'].update(path='docs/other.json'),
            lambda r: r['branding']['decision'].update(sha256='0'*64),
            lambda r: r['branding']['files'][0].update(sha256='0'*64),
            lambda r: r['branding']['files'].reverse(),
            lambda r: r['branding']['files'].pop(),
        ]
        for change in changes:
            review = json.loads(original); change(review)
            self.document['materialReview'] = review; self.write_manifest()
            with self.subTest(review=review), self.assertRaisesRegex(ValueError, 'materialReview'):
                self.check(self.app, fixture=False)
        self.document['materialReview'] = None; self.write_manifest()
        with self.assertRaisesRegex(ValueError, 'materialReview'):
            self.check(self.app, fixture=False)

    def test_original_branding_review_does_not_bypass_channel_manifest_pin_or_file_bytes(self):
        self.original_branding_fixture()
        for channel in ('isolated-build-test', 'audition-only'):
            self.document['channel'] = channel; self.write_manifest()
            with self.subTest(channel=channel), self.assertRaises(ValueError):
                self.check(self.app, fixture=True)
        self.document['channel'] = 'public-release'; self.write_manifest()
        self.manifest.write_bytes(self.manifest.read_bytes()+b' ')
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            self.check(self.app, fixture=False)
        for row in self.rows:
            if row['path'] == ICON: row['sha256'] = '0'*64
        self.write_manifest()
        with self.assertRaisesRegex(ValueError, 'branding does not match'):
            self.check(self.app, fixture=False)
        self.original_branding_fixture()
        self.document['files'] = [row for row in self.rows if not row['path'].endswith('login-approved.png')]
        self.write_manifest()
        with self.assertRaisesRegex(ValueError, 'branding does not match'):
            self.check(self.app, fixture=False)
        self.original_branding_fixture()
        with zipfile.ZipFile(self.hap) as archive:
            entries = [(name, b'x'*len(archive.read(name)) if name == ICON else archive.read(name))
                       for name in archive.namelist()]
        self.make_hap(entries)
        with self.assertRaisesRegex(ValueError, 'material SHA-256 mismatch'):
            self.check(self.app, fixture=False)

    def labelled_fixture(self):
        self.original_branding_fixture()
        target = 'resources/rawfile/web/icons/login-approved.png'
        with zipfile.ZipFile(self.hap) as archive:
            entries = {name: archive.read(name) for name in archive.namelist()}
        source = self.root / 'original.png'; source.write_bytes(entries[target])
        output = self.root / 'labelled.png'
        # Exercise the actual Node producer and the independent Python reader.
        code = """import {readFile,writeFile} from 'node:fs/promises';
import {labelAiMedia} from './scripts/aigc-media-metadata.mjs';
const [source,out]=process.argv.slice(1),metadata={Label:'1',ContentProducer:'fixture-producer',ProduceID:'fixture-id',ReservedCode1:'',ContentPropagator:'fixture-producer',PropagateID:'fixture-id',ReservedCode2:''};
const result=labelAiMedia(await readFile(source),'image/png',metadata);await writeFile(out,result.bytes);console.log(JSON.stringify(result.receipt));"""
        result = subprocess.run(['node', '--input-type=module', '-e', code, str(source), str(output)],
                                cwd=SCRIPT.parents[2], capture_output=True, check=True)
        row = {'path': target, **json.loads(result.stdout)}
        entries[target] = output.read_bytes()
        self.document['files'] = [{k: row[k] for k in ('path', 'bytes', 'sha256')} if r['path'] == target else r
                                  for r in self.document['files']]
        self.document['aiMetadata'] = dict(schemaVersion=1, kind='exact-ai-metadata-derivations',
                                          sourceRegistries=[], derivations=[row], unresolved=[],
                                          embeddedExamMedia='original bytes retained', c2paSignaturesRevalidated=False)
        self.write_manifest(); self.make_hap(entries.items())
        return row, entries

    def test_exact_labelled_branding_keeps_original_review_and_independent_payload_check(self):
        row, _ = self.labelled_fixture()
        for artifact in (self.hap, self.app):
            result = self.check(artifact, fixture=False)
            self.assertEqual(result['aiMetadataVerifiedFiles'], 1)
            self.assertEqual(result['materialReview'], self.review)
            self.assertFalse(result['readyForRelease'])
        self.assertNotEqual(row['sha256'], row['originalSha256'])

    def test_labelled_media_rejects_wrong_origin_invariant_label_channel_and_missing_member(self):
        self.labelled_fixture()
        original = json.dumps(self.document)
        changes = [
            lambda d: d['aiMetadata']['derivations'][0].update(originalSha256='0'*64),
            lambda d: d['aiMetadata']['derivations'][0]['invariants'].update(nonXmpChunksSha256='0'*64),
            lambda d: d['aiMetadata']['derivations'][0]['metadata'].update(ContentProducer=''),
            lambda d: d['aiMetadata']['derivations'][0]['metadata'].update(ProduceID='a different valid ID'),
            lambda d: d['aiMetadata'].update(c2paSignaturesRevalidated=True),
            lambda d: d.update(channel='isolated-build-test'),
            lambda d: d['files'].pop(),
        ]
        for change in changes:
            self.document = json.loads(original); change(self.document); self.write_manifest()
            with self.subTest(change=changes.index(change)), self.assertRaises(ValueError):
                self.check(self.app, fixture=True)

    def test_changed_png_payload_cannot_pass_by_updating_only_final_file_sha(self):
        row, entries = self.labelled_fixture()
        target = row['path']; data = bytearray(entries[target]); at = 8
        while at < len(data):
            size = int.from_bytes(data[at:at+4], 'big'); end = at+size+12
            if data[at+4:at+8] == b'IDAT':
                data[at+8] ^= 1
                data[end-4:end] = materials.zlib.crc32(data[at+4:end-4]).to_bytes(4, 'big')
                break
            at = end
        entries[target] = bytes(data); row['sha256'] = sha(data)
        next(r for r in self.document['files'] if r['path'] == target)['sha256'] = sha(data)
        self.write_manifest(); self.make_hap(entries.items())
        with self.assertRaisesRegex(ValueError, 'PNG payload invariant differs'):
            self.check(self.app, fixture=False)

    def labelled_webp(self, odd=True):
        # Decodable 1x1 key frame. Exercise both an even-sized frame and a
        # shorter frame whose last zero is RIFF padding, without theme assets.
        frame = bytes.fromhex('3001009d012a010001000ec0fe25a400037000000000')
        source = webp(riff_chunk(b'VP8 ', frame[:-1] if odd else frame))
        code = """import {labelAiMedia} from './scripts/aigc-media-metadata.mjs';
const metadata={Label:'1',ContentProducer:JSON.parse(process.argv[2]),ProduceID:'img-1',ReservedCode1:'',
  ContentPropagator:'fixture',PropagateID:'id',ReservedCode2:''};
const result=labelAiMedia(Buffer.from(process.argv[1],'hex'),'image/webp',metadata);
console.log(JSON.stringify({hex:result.bytes.toString('hex'),receipt:result.receipt}));"""
        producer = '测试<>&"\'' + ('A' if odd else '')
        result = subprocess.run(['node', '--input-type=module', '-e', code, source.hex(), json.dumps(producer)],
                                cwd=SCRIPT.parents[2], capture_output=True, check=True)
        output = json.loads(result.stdout)
        data = bytes.fromhex(output['hex'])
        row = dict(output['receipt'], path='resources/rawfile/web/scenes/fixture.webp')
        self.assertEqual((row['originalBytes'], row['originalSha256']), (len(source), sha(source)))
        self.assertEqual(row['invariants'], {'nonXmpChunksSha256': sha(source[12:])})
        self.assertEqual(data[30:60], source[12:])
        self.assertEqual(int.from_bytes(data[64:68], 'little') % 2, int(odd))
        return data, row

    def test_webp_node_derivative_in_hap_and_app_requires_public_receipt_and_original_frame(self):
        for odd in (False, True):
            data, row = self.labelled_webp(odd)
            self.document.update(channel='public-release', aiMetadata=dict(
                schemaVersion=1, kind='exact-ai-metadata-derivations', derivations=[row],
                unresolved=[], c2paSignaturesRevalidated=False))
            self.document['files'] = self.rows + [{k: row[k] for k in ('path', 'bytes', 'sha256')}]
            self.write_manifest()
            self.make_hap(self.base + [(row['path'], data)])
            for artifact in (self.hap, self.app):
                result = self.check(artifact, fixture=False)
                self.assertEqual(result['aiMetadataVerifiedFiles'], 1)
                self.assertFalse(result['readyForRelease'])
        for channel in ('isolated-build-test', 'theme-device-qa'):
            self.document['channel'] = channel
            self.write_manifest()
            with self.assertRaises(ValueError):
                self.check(self.hap)
        self.document['channel'] = 'public-release'
        target = row['path']
        for path in ('resources/base/media/fixture.webp', 'resources/rawfile/web/fixture.png'):
            row['path'] = self.document['files'][-1]['path'] = path
            self.write_manifest()
            with self.assertRaisesRegex(ValueError, 'WebP derivation path'):
                self.check(self.hap, fixture=False)
        row['path'] = self.document['files'][-1]['path'] = target
        changed = bytearray(data)
        changed[50] ^= 1  # Compressed data past the VP8 header
        row['sha256'] = self.document['files'][-1]['sha256'] = sha(changed)
        self.write_manifest()
        self.make_hap(self.base + [(row['path'], changed)])
        with self.assertRaisesRegex(ValueError, 'WebP payload invariant'):
            self.check(self.app, fixture=False)

    def test_webp_requires_exact_origin_and_metadata(self):
        data, row = self.labelled_webp()
        for changes in (dict(originalSha256='0'*64), dict(originalBytes=row['originalBytes']-1),
                        dict(invariants={'nonXmpChunksSha256': sha(data[38:59])}),
                        dict(invariants=dict(row['invariants'], extra=True)),
                        dict(metadata=dict(row['metadata'], extra='unexpected')),
                        dict(metadata=dict(row['metadata'], ProduceID='img-2'))):
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                materials.verify_derivative(data, dict(row, **changes))

    def test_webp_rejects_truncation_padding_reordering_extra_chunks_and_wrong_labels(self):
        data, row = self.labelled_webp()
        canvas, frame, xmp = data[12:30], data[30:60], data[60:]
        cases = [
            data[:-1], b'RIFX' + data[4:], data[:8] + b'WAVE' + data[12:],
            webp(frame), webp(canvas, frame), webp(canvas, xmp, frame), webp(canvas, frame, frame, xmp),
            webp(canvas, frame, xmp, xmp), webp(canvas, frame, xmp, b'\0'),
            webp(canvas, frame, riff_chunk(b'EXIF', b''), xmp), webp(canvas, b'VP8L'+frame[4:], xmp),
            webp(canvas, frame[:-1]+b'x', xmp), webp(canvas, frame, xmp[:-1]+b'x'),
            webp(canvas, frame, xmp[:7]), webp(canvas, frame, xmp[:-1]), webp(canvas, frame, xmp[:-2]),
            webp(canvas, frame, b'XMP\0'+xmp[4:]), webp(canvas, frame, xmp.replace(b'img-1', b'img-2')),
            webp(canvas, frame, riff_chunk(b'XMP ', xmp[8:-1] + b' ')),
        ]
        for index, bad in enumerate(cases):
            with self.subTest(index=index), self.assertRaises(ValueError):
                materials.verify_derivative(bad, row)

    def test_webp_checks_vp8_and_vp8x_independently_of_source_hashes(self):
        data, row = self.labelled_webp()
        for index in (20, 21, 24, 26, 27, 29):  # flags, reserved byte, both 24-bit dimensions
            bad = bytearray(data)
            bad[index] ^= 1
            with self.subTest(index=index), self.assertRaisesRegex(ValueError, 'WebP canvas'):
                materials.verify_derivative(bad, row)
        original = data[38:59]
        frames = [original[:10]]
        for index, mask in ((0, 1), (3, 1), (6, 1), (8, 1), (7, 0x40), (9, 0x80)):
            changed = bytearray(original)
            changed[index] ^= mask
            frames.append(changed)
        for body in frames:
            chunk = riff_chunk(b'VP8 ', body)
            source = webp(chunk)
            changes = dict(originalSha256=sha(source), originalBytes=len(source),
                           invariants={'nonXmpChunksSha256': sha(chunk)})
            with self.subTest(body=body), self.assertRaisesRegex(ValueError, 'WebP (VP8|canvas)'):
                materials.verify_derivative(webp(data[12:30], chunk, data[60:]), dict(row, **changes))

    def test_independent_reader_accepts_id3_versions_and_riff_then_rejects_changed_audio(self):
        code = """import {labelAiMedia} from './scripts/aigc-media-metadata.mjs';
const metadata={Label:'1',ContentProducer:'微光英语',ProduceID:'fixture-1',ReservedCode1:'',ContentPropagator:'微光英语',PropagateID:'fixture-1',ReservedCode2:''};
const wav=Buffer.from('524946462800000057415645666d74201000000001000100c05d000080bb000002001000646174610400000001020304','hex');
const inputs=[[Buffer.from([73,68,51,3,0,0,0,0,0,0,255,251,144,0,1,2]),'audio/mpeg'],[Buffer.from([255,251,144,0,1,2]),'audio/mpeg'],[wav,'audio/wav']];
console.log(JSON.stringify(inputs.map(([b,m])=>{const v=labelAiMedia(b,m,metadata);return {data:v.bytes.toString('base64'),receipt:v.receipt};})));"""
        rows = json.loads(subprocess.run(['node', '--input-type=module', '-e', code], cwd=SCRIPT.parents[2],
                                         capture_output=True, check=True).stdout)
        import base64
        for row in rows:
            data = base64.b64decode(row['data']); receipt = row['receipt']
            materials.verify_derivative(data, receipt)
            changed = bytearray(data)
            # Alter a payload byte, not the label or its container.
            changed[-1 if receipt['mime'] == 'audio/mpeg' else 44] ^= 1
            with self.subTest(mime=receipt['mime']), self.assertRaisesRegex(ValueError, 'payload invariant'):
                materials.verify_derivative(changed, receipt)

    def test_external_pin_fixture_mode_and_required_icons(self):
        with self.assertRaisesRegex(ValueError, 'channel'):
            self.check(self.app, fixture=False)
        self.manifest.write_bytes(self.manifest.read_bytes() + b'\n')
        with self.assertRaisesRegex(ValueError, 'SHA-256'):
            self.check(self.hap)
        for missing in (INDEX, ICON, SPLASH):
            self.document['files'] = [row for row in self.rows if row['path'] != missing]
            self.write_manifest()
            with self.subTest(missing=missing), self.assertRaisesRegex(ValueError, 'lacks'):
                self.check(self.app)

    def test_manifest_validation(self):
        for row in (dict(self.rows[0]), dict(self.rows[0], path='resources/rawfile/private.txt'),
                    dict(self.rows[0], bytes=True), dict(self.rows[0], sha256='invalid')):
            self.document['files'] = self.rows + [row]
            self.write_manifest()
            with self.subTest(row=row), self.assertRaises(ValueError):
                self.check(self.hap)
        self.manifest.write_bytes(b'{"schemaVersion":1,"schemaVersion":2}')
        self.pin = sha(self.manifest.read_bytes())
        with self.assertRaisesRegex(ValueError, 'duplicate manifest key'):
            self.check(self.hap)

    def test_exact_material_set_bytes_and_length(self):
        for path in DATA:
            for replacement in (None, b'x' * len(DATA[path]), DATA[path] + b'x'):
                changed = [(name, data) for name, data in self.base if name != path]
                if replacement is not None:
                    changed.append((path, replacement))
                self.make_hap(changed)
                for artifact in (self.hap, self.app):
                    with self.subTest(path=path, replacement=replacement, artifact=artifact.name), self.assertRaises(ValueError):
                        self.check(artifact)

    def test_unlisted_rawfiles_qualified_media_and_ambiguous_members(self):
        for path in ('resources/rawfile/note.txt', 'resources/rawfile/web/private.mp3', 'resources/dark/media/app_icon.png',
                     'resources/en_US/media/alternate.jpg', 'Resources/base/MEDIA/extra.png', 'resources/rawfile',
                     '../etc', '/unsafe', 'C:/unsafe', 'resources/rawfile/web/../secret', 'resources\\rawfile\\bad',
                     INDEX, INDEX.upper(), 'resources/rawfile/web/assets/DEMO.css', 'module.json/sub', 'extra.hap'):
            self.make_hap([*self.base, (path, b'z')])
            with self.subTest(path=path), self.assertRaises(ValueError):
                self.check(self.app)

    def test_single_entry_module_only_and_no_loose_pack_materials(self):
        entry = ('entry-default.hap', self.hap.read_bytes())
        for files in ([('pack.info', b'{}')], [entry, entry], [entry, ('feature.hap', b'z')],
                      [entry, ('library.hsp', b'z')], [entry, ('resources/rawfile/web/private.jpg', b'z')],
                      [('other/entry.hap', entry[1])], [('entry.hap', b'not a zip')]):
            self.app.write_bytes(zipped([('pack.info', json.dumps(PACK).encode()), *files]))
            with self.subTest(files=[n for n, _ in files]), self.assertRaises((ValueError, zipfile.BadZipFile)):
                self.check(self.app)

    def test_pack_and_nested_module_must_agree(self):
        for field, value in [('name', 'another'), ('moduleType', 'feature')]:
            pack = {**PACK, 'packages': [{**PACK['packages'][0], field: value}]}
            self.app.write_bytes(zipped([('pack.info', json.dumps(pack).encode()), ('entry-default.hap', self.hap.read_bytes())]))
            with self.subTest(field=field), self.assertRaises(ValueError):
                self.check(self.app)
        for module in ({'name': 'entry', 'type': 'feature'}, {'name': 'another', 'type': 'entry'}):
            self.make_hap([*DATA.items(), ('module.json', json.dumps({'module': module}).encode())])
            with self.subTest(module=module), self.assertRaises(ValueError):
                self.check(self.app)

    def test_links_directories_and_corruption(self):
        linked = zipfile.ZipInfo('resources/rawfile/web/link')
        linked.create_system = 3
        linked.external_attr = (stat.S_IFLNK | 0o777) << 16
        for extra in ((linked, b'demo.css'), ('directory/', b'not empty')):
            self.make_hap([*self.base, extra])
            with self.assertRaisesRegex(ValueError, 'ZIP member type'):
                self.check(self.app)
        self.app.write_bytes(b'not an archive')
        with self.assertRaises(zipfile.BadZipFile):
            self.check(self.app)

    def test_cli_success_failure_json_and_read_only_input(self):
        report = self.root / 'result.json'
        args = [sys.executable, '-B', str(SCRIPT), str(self.app), '--manifest', str(self.manifest),
                '--manifest-sha256', self.pin]
        before = sha(self.app.read_bytes())
        denied = subprocess.run(args, capture_output=True, check=False)
        self.assertEqual(denied.returncode, 1)
        self.assertEqual(json.loads(denied.stdout)['status'], 'FAIL')
        permitted = subprocess.run(args + ['--allow-test-fixture', '--report', str(report)], capture_output=True, check=True)
        self.assertEqual(json.loads(permitted.stdout), json.loads(report.read_bytes()))
        self.assertEqual(sha(self.app.read_bytes()), before)


if __name__ == '__main__':
    unittest.main()
