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


def api(path, token=None, body=None, workspace=None):
    h = {'Content-Type': 'application/json', 'X-Tenant': 'mycompany', 'X-UBOS-CSRF': '1'}
    if token: h['Authorization'] = f'Bearer {token}'
    if workspace: h['X-Workspace'] = workspace
    q = urllib.request.Request(API + path, headers=h, method='GET' if body is None else 'POST', data=None if body is None else json.dumps(body).encode())
    with urllib.request.urlopen(q) as r: return json.loads(r.read() or b'null')


def nodes():
    for _ in range(6):
        adb('shell', 'uiautomator', 'dump', '/sdcard/ui.xml')
        x = adb('exec-out', 'cat', '/sdcard/ui.xml')
        try: return list(ET.fromstring(x[x.index('<?xml'):]).iter('node'))
        except (ValueError, ET.ParseError): time.sleep(1)
    return []


def find(text, exact=True):
    return next((n for n in nodes() if (n.get('text') == text or n.get('content-desc') == text if exact else text in n.get('text', ''))), None)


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
adb('shell', 'am', 'start', '-W', '-n', f'{PKG}/.MainActivity'); time.sleep(4)
shot('01-login')
tap('Have a pairing code from the website?', scroll=True)
fill('https://api.ubos.in', 'http://10.0.2.2:4000')
fill('Organization code', 'mycompany')
fill('6-digit pairing code', api('/api/v1/devices/pair-code', rm, {})['code'])
tap('Connect'); time.sleep(8)
shot('02-home')
tap('Leads'); shot('03-leads')
tap('All mine', exact=False); shot('04-leads-all')
tap('Follow-ups'); shot('05-follow-ups')
tap('Calls'); time.sleep(3); shot('06-calls')
tap('Menu'); time.sleep(3); shot('07-menu')
tap('Customers', scroll=True); time.sleep(9); shot('07b-customers-page')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
tap('Home'); tap('Calendar & Tasks', scroll=True); time.sleep(8); shot('07c-calendar-page')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)
tap('Search'); adb('shell', 'input', 'text', lead['name'].split()[0]); time.sleep(4); shot('07d-search')
adb('shell', 'input', 'keyevent', 'KEYCODE_ESCAPE'); time.sleep(1); tap('Back')
tap('Leads'); tap('Add a lead'); shot('08-add-lead')
adb('shell', 'input', 'keyevent', 'KEYCODE_BACK'); time.sleep(1)

# A notification from UBOS while the app is on screen (its own sync brings it: no Firebase here).
from datetime import datetime, timedelta, timezone
due = (datetime.now(timezone.utc) + timedelta(hours=5)).strftime('%Y-%m-%dT%H:%M:%SZ')
api('/api/v1/tasks', admin, {'type': 'task', 'title': 'Send the Vastu plan today', 'dueAt': due, 'assigneeId': arjun, 'leadId': lead['id']}, vastu)
time.sleep(14)
adb('shell', 'cmd', 'statusbar', 'expand-notifications'); time.sleep(3)
shot('09-notification')
tap('Send the Vastu plan today', exact=False); time.sleep(4)
shot('10-lead-from-notification')
tap('Calls and history'); shot('11-lead-history')
tap('Remark'); time.sleep(2); shot('12-remark')

crash = [l for l in adb('logcat', '-d', '-s', 'AndroidRuntime:E').splitlines() if 'AndroidRuntime' in l]
if crash:
    print('\n'.join(crash[:40])); sys.exit('The app crashed')
print('No crashes')
