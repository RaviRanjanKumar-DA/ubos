import { describe, expect, it } from 'vitest';
import { chatFileAllowed, cleanFileName, dmKey, findMentions, jitsiRoomUrl, meetingProvider } from './chat';

describe('chat', () => {
  it('checks shared files by type and size', () => {
    expect(chatFileAllowed('application/pdf', 1000)).toBeNull();
    expect(chatFileAllowed('image/jpeg; charset=binary', 5)).toBeNull();
    expect(chatFileAllowed('application/x-msdownload', 10)).toMatch(/cannot be shared/);
    expect(chatFileAllowed('image/png', 11 * 1024 * 1024)).toMatch(/10 MB/);
    expect(chatFileAllowed('image/png', 0)).toMatch(/empty/);
    expect(cleanFileName('../../etc/pass wd".pdf')).toBe('.._.._etc_pass wd_.pdf');
    expect(cleanFileName('')).toBe('file');
  });
  it('keys direct messages the same way round and makes unguessable rooms', () => {
    expect(dmKey('b', 'a')).toBe(dmKey('a', 'b'));
    expect(jitsiRoomUrl('https://meet.jit.si/', 'My Company', 'Ab9$x')).toBe('https://meet.jit.si/mycompany-Ab9x');
  });
  it('recognises meeting links and refuses unsafe ones', () => {
    expect(meetingProvider('https://meet.google.com/abc-defg-hij')).toBe('google_meet');
    expect(meetingProvider('https://us02web.zoom.us/j/123')).toBe('zoom');
    expect(meetingProvider('https://teams.microsoft.com/l/meetup-join/x')).toBe('teams');
    expect(meetingProvider('https://meet.jit.si/room')).toBe('jitsi');
    expect(meetingProvider('https://example.com/x')).toBe('other');
    expect(meetingProvider('http://meet.google.com/x')).toBeNull();
    expect(meetingProvider('javascript:alert(1)')).toBeNull();
    expect(meetingProvider('https://user:pw@meet.google.com/x')).toBeNull();
  });
  it('finds @mentions by full name, longest names first, not inside longer words', () => {
    const people = [{ id: '1', name: 'Neha' }, { id: '2', name: 'Neha Sharma' }, { id: '3', name: 'Arjun' }];
    expect(findMentions('Hi @Neha Sharma please check', people)).toEqual(['2']);
    expect(findMentions('@Neha Sharma and @Neha', people)).toEqual(['2', '1']);
    expect(findMentions('@arjun, call back', people)).toEqual(['3']);
    expect(findMentions('@Arjunkumar here', people)).toEqual([]);
    expect(findMentions('no mention', people)).toEqual([]);
  });
});
