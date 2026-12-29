"""Signs the Android app in on a virtual phone, walks through its screens and saves a picture of each.

Usage: python3 scripts/android-screens.py <app-debug.apk> <folder for the pictures>
Needs a running emulator (adb), the API on port 4000 with sample data (yarn db:demo) and the website on port 3030, both
set up for the address the emulator reaches this computer at (http://10.0.2.2).
"""
import json, os, re, subprocess, sys, time, urllib.request
import xml.etree.ElementTree as ET

APK, OUT = sys.argv[1], sys.argv[2]
API, PASSWORD, PKG = 'http://localhost:4000', os.environ.get('UBOS_DEV_PASSWORD', 'Ubos@2026dev'), 'app.ubos.mobile'
os.makedirs(OUT, exist_ok=True)


def adb(*a, binary=False):
    r = subprocess.run(['adb', *a], capture_output=True, timeout=120)
    return r.stdout if binary else (r.stdout + r.stderr).decode(errors='replace')


def api(path, token=None, body=None, workspace=None, method=None):
    h = {'Content-Type': 'application/json', 'X-Tenant': 'mycompany', 'X-UBOS-CSRF': '1'}
    if token: h['Authorization'] = f'Bearer {token}'
    if workspace: h['X-Workspace'] = workspace
    q = urllib.request.Request(API + path, headers=h, method=method or ('GET' if body is None else 'POST'), data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(q) as r: return json.loads(r.read() or b'null')


def nodes():
    for _ in range(6):
        adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml')
        x = adb('exec-out', 'cat', '/sdcard/ui.xml')
        try: return list(ET.fromstring(x[x.index('<?xml'):]).iter('node'))
        except (ValueError, ET.ParseError): time.sleep(1)
    return []


def find(text, exact=True):
    hits = [n for n in nodes() if (n.get('text') == text or n.get('content-desc') == text if exact else text in n.get('text', ''))]
    # A heading can have the same words as a button ("Customers" in the menu): the button is meant.
    return next((n for n in hits if n.get('clickable') == 'true'), hits[0] if hits else None)


def box(text):
    """The text box with this name or this text in it (its name also stands above it as plain text)."""
    return next((n for n in nodes() if n.get('class', '').endswith('EditText') and text in (n.get('text'), n.get('content-desc'))), None)


def tap(text, exact=True, tries=8, scroll=False, look=find):
    for _ in range(tries):
        n = look(text, exact) if look is find else look(text)
        if n is not None:
            a, b, c, d = map(int, re.findall(r'\d+', n.get('bounds')))
            adb('shell', 'input', 'tap', str((a + c) // 2), str((b + d) // 2)); time.sleep(1.5)
            return
        if scroll: adb('shell', 'input', 'swipe', '540', '1700', '540', '900', '300')
        time.sleep(1)
    shot('stuck')
    raise SystemExit(f'"{text}" is not on the screen: {[n.get("text") for n in nodes() if n.get("text")]}')


def fill(old, new):
    tap(old, look=box)
    adb('shell', 'input', 'keyevent', 'KEYCODE_MOVE_END')
    adb('shell', 'input', 'keyevent', *(['KEYCODE_DEL'] * 30))
    adb('shell', 'input', 'text', new)
    adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE'); time.sleep(1)


def shot(name):
    with open(f'{OUT}/{name}.png', 'wb') as f: f.write(adb('exec-out', 'screencap', '-p', binary=True))
    print('picture', name, flush=True)


admin = api('/api/v1/auth/login', body={'identifier': 'admin@mycompany.local', 'password': PASSWORD})['accessToken']
rm = api('/api/v1/auth/login', body={'identifier': 'arjun', 'password': PASSWORD})['accessToken']
vastu = next(w['id'] for w in api('/api/v1/auth/me', admin)['workspaces'] if w['name'] == 'Vastu Consultation / Audit')
arjun = next(u['id'] for u in api('/api/v1/users', admin) if u['email'] == 'rm@mycompany.local')
lead = next(l for l in api('/api/v1/leads', admin, workspace=vastu) if l['ownerId'] == arjun)

print(adb('install', '-g', APK))
adb('shell', 'settings', 'put', 'global', 'sysui_demo_allowed', '1')
adb('logcat', '-c')


def open_module(title, page):
    """In a long menu the pages are inside their module; a short menu shows them at once."""
    if find(page) is None: tap(title, scroll=True)


def pair(token, picture=None):
    adb('shell', 'am', 'start', '-W', '-n', f'{PKG}/.MainActivity'); time.sleep(4)
    if picture: shot(picture)
    tap('Have a pairing code from the website?', scroll=True)
    fill('https://api.ubos.in', 'http://10.0.2.2:4000')
    fill('Organization code', 'mycompany')
    fill('6-digit pairing code', api('/api/v1/devices/pair-code', token, {})['code'])
    tap('Connect'); time.sleep(8)


# The whole login fits on one screen: on this phone, and on a narrow one (1080 x 2412, 360 dp wide).
def login_fits(picture):
    adb('shell', 'am', 'start', '-W', '-n', f'{PKG}/.MainActivity'); time.sleep(4); shot(picture)
    if find('Server: api.ubos.in', exact=False) is None: raise SystemExit(f'The login does not fit on one screen ({picture})')
    page = next((n for n in nodes() if n.get('class', '').endswith('ScrollView')), None)
    if page is None or page.get('scrollable') == 'true': raise SystemExit(f'The login has to be scrolled ({picture})')
    adb('shell', 'am', 'force-stop', PKG)


login_fits('01a-login')
adb('shell', 'wm', 'size', '1080x2412'); adb('shell', 'wm', 'density', '480'); time.sleep(3)
login_fits('01b-login-narrow')
adb('shell', 'wm', 'size', 'reset'); adb('shell', 'wm', 'density', 'reset'); time.sleep(3)

pair(rm, '01-login')
shot('02-home')
tap('Leads'); shot('03-leads')
tap('All mine', exact=False); shot('04-leads-all')
tap('Follow-ups'); shot('05-follow-ups')
tap('Calls'); time.sleep(3); shot('06-calls')
tap('Menu'); time.sleep(3); shot('07-menu')
open_module('Leads & Sales', 'Customers'); time.sleep(1); shot('07a-menu-module')
tap('Customers', scroll=True); time.sleep(9); shot('07b-customers-page')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
tap('Home'); tap('Calendar & Tasks', scroll=True); time.sleep(8); shot('07c-calendar-page')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
tap('Search'); adb('shell', 'input', 'text', lead['name'].split()[0]); time.sleep(4); shot('07d-search')
adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE'); time.sleep(1); tap('Back')
tap('Leads'); tap('Add a lead'); shot('08-add-lead')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)

# Call recordings: a call with a lead and a personal one, both recorded into a folder the app cannot know. Once the
# folder is chosen the lead's recording must reach UBOS, and nothing of the personal call.
def press(*texts):
    """Taps the first of these words, however the phone writes them (its file picker is not ours)."""
    for _ in range(10):
        for n in nodes():
            if n.get('text', '').lower() in texts:
                a, b, c, d = map(int, re.findall(r'\d+', n.get('bounds')))
                adb('shell', 'input', 'tap', str((a + c) // 2), str((b + d) // 2)); time.sleep(2)
                return
        time.sleep(1)
    shot('stuck'); raise SystemExit(f'None of {texts} is on the screen: {[n.get("text") for n in nodes() if n.get("text")]}')


def recorded_call(number, name):
    began = int(time.time() * 1000) - 6000
    print(adb('shell', 'content', 'insert', '--uri', 'content://call_log/calls', '--bind', f'number:s:{number}', '--bind', 'type:i:2', '--bind', f'date:l:{began}', '--bind', 'duration:i:5', '--bind', 'new:i:0'))
    adb('shell', f'mkdir -p /sdcard/MyRecorder && dd if=/dev/urandom of=/sdcard/MyRecorder/{name} bs=1000 count=30')
    time.sleep(8)


number = api(f'/api/v1/leads/{lead["id"]}', admin, workspace=vastu)['mobile']
recorded_call(number, 'clip-1.m4a')
recorded_call('+919000000001', 'clip-2.m4a')
tap('Skip') # the question how the call with the lead went; the personal call is not asked about
tap('Calls'); tap('Sync calls and recordings'); shot('08a-recordings')
tap('Choose folder'); time.sleep(3); shot('08b-choose-folder')
press('myrecorder'); press('use this folder'); press('allow'); time.sleep(10); shot('08c-recordings-synced')
made = [c for c in api('/api/v1/calls?limit=500', admin) if c['channel'] == 'sim']
print([(c['phone'], c['talkSec'], c['recording']) for c in made])
if [c['recording'] for c in made if c['talkSec'] == 5] != ['ready']: raise SystemExit("The recording of the lead's call did not reach UBOS")
if any('9000000001' in (c['phone'] or '') for c in made): raise SystemExit('A personal call reached UBOS')
tap('Back')

# A notification from UBOS while the app is on screen (its own sync brings it: no Firebase here).
from datetime import datetime, timedelta, timezone
due = (datetime.now(timezone.utc) + timedelta(hours=5)).strftime('%Y-%m-%dT%H:%M:%SZ')
api('/api/v1/tasks', admin, {'type': 'task', 'title': 'Send the Vastu plan today', 'dueAt': due, 'assigneeId': arjun, 'leadId': lead['id']}, vastu)
time.sleep(14)
adb('shell', 'cmd', 'statusbar', 'expand-notifications'); time.sleep(3)
shot('09-notification')
tap('Send the Vastu plan today', exact=False); time.sleep(4)
shot('10-lead-from-notification')
tap('History'); shot('11-lead-history')
tap('Remark'); time.sleep(2); shot('12-remark')

# Each role sees its own app: an accountant and somebody from operations, with the ready-made roles.
PRESETS = {p['name']: p for p in json.loads(subprocess.check_output(['node', '-e', "console.log(JSON.stringify(require('./packages/shared/dist').ROLE_PRESETS))"]))}
manager = api('/api/v1/auth/login', body={'identifier': 'manager@mycompany.local', 'password': PASSWORD})['accessToken']
api('/api/v1/billing-profile', manager, {'legalName': 'My Company Pvt Ltd', 'gstin': '27AAPFU0939F1ZV', 'stateCode': '27', 'address': '12 MG Road, Pune', 'invoicePrefix': 'MC'}, vastu, 'PUT')
some = api('/api/v1/leads', manager, workspace=vastu)[:4]
for i, l in enumerate(some):
    late = (datetime.now(timezone.utc) - timedelta(days=3 * i - 2)).strftime('%Y-%m-%dT%H:%M:%SZ')
    inv = api('/api/v1/invoices', manager, {'leadId': l['id'], 'items': [{'description': 'Vastu consultation', 'hsnSac': '998399', 'qty': 1 + i, 'unitPaise': 1500000, 'discountPaise': 0, 'gstBp': 1800}], 'placeOfSupply': '27', 'dueAt': late}, vastu)
    api(f'/api/v1/invoices/{inv["id"]}/issue', manager, {}, vastu)
    if i == 0: api(f'/api/v1/invoices/{inv["id"]}/payments', manager, {'mode': 'upi', 'amountPaise': 1770000}, vastu)


def sign_in_as(name, role, grants=None, before=None):
    made = api('/api/v1/roles', admin, {'name': role, 'grants': grants or PRESETS[role]['grants']})
    email = f'{role.lower()}@mycompany.local'
    user = api('/api/v1/users', admin, {'name': name, 'email': email, 'sendInvite': False, 'roles': [{'roleId': made['id'], 'workspaceId': None}]})
    first = api('/api/v1/auth/login', body={'identifier': email, 'password': user['temporaryPassword']})['accessToken']
    api('/api/v1/auth/password', first, {'currentPassword': user['temporaryPassword'], 'newPassword': PASSWORD + '-9'})
    mine = api('/api/v1/auth/login', body={'identifier': email, 'password': PASSWORD + '-9'})['accessToken']
    api('/api/v1/tasks', admin, {'type': 'task', 'title': 'Send the monthly report', 'dueAt': due, 'assigneeId': user['id']}, vastu)
    if before: before(user['id'])
    adb('uninstall', PKG); print(adb('install', '-g', APK))
    pair(mine)


sign_in_as('Neha Gupta', 'Accounts'); shot('13-accounts-home')
if find('Leads') is not None or find('Calls') is not None: raise SystemExit('An accountant sees sales tabs')
tap('Tasks'); shot('14-accounts-tasks')
tap('Menu'); time.sleep(3); shot('15-accounts-menu')
tap('Home'); tap('Invoices'); time.sleep(9); shot('16-accounts-invoices')
sign_in_as('Imran Shaikh', 'Operations'); shot('17-operations-home')
if find('Leads') is not None or find('Invoices') is not None: raise SystemExit('Operations sees sales or accounts')
tap('Menu'); time.sleep(3); shot('18-operations-menu')


def classes(teacher):
    today = datetime.now(timezone(timedelta(hours=5, minutes=30)))
    course = api('/api/v1/products', admin, {'name': 'Vastu basics', 'mrpPaise': 500000, 'gstRate': 18, 'accessKind': 'course', 'validityDays': 365}, vastu)
    start = (today - timedelta(days=10)).strftime('%Y-%m-%d')
    batch = api('/api/v1/batches', admin, {'packageId': course['id'], 'startsOn': start, 'days': list(range(7)), 'name': 'Morning batch', 'startTime': '07:00', 'endTime': '08:30', 'room': 'Room 2', 'teacherId': teacher}, vastu)
    student = api(f'/api/v1/leads/{lead["id"]}', admin, workspace=vastu)['customerId']
    api(f'/api/v1/batches/{batch["id"]}/students', admin, {'customerIds': [student], 'joinedOn': start}, vastu)


# A teacher sees only their own classes, and takes attendance on the phone.
sign_in_as('Meera Joshi', 'Teacher', [{'key': 'events.checkin', 'scope': 'WORKSPACE'}], classes); shot('19-teacher-home')
if find('Leads') is not None or find('Invoices') is not None: raise SystemExit('A teacher sees sales or accounts')
tap('Morning batch', exact=False, scroll=True); time.sleep(9); shot('20-batch-attendance')

crash = [l for l in adb('logcat', '-d', '-s', 'AndroidRuntime:E').splitlines() if 'AndroidRuntime' in l]
if crash:
    print('\n'.join(crash[:40])); sys.exit('The app crashed')
print('No crashes')
