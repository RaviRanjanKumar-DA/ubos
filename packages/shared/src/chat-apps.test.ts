import { describe, expect, it } from 'vitest';
import { parseChatCommand, slackEscape, teamsEscape, validChatWebhook, validLinkCode } from './chat-apps';

describe('chat apps', () => {
  it('accepts only the providers’ webhook hosts', () => {
    expect(validChatWebhook('slack', 'https://hooks.slack.com/services/T000/B000/XXXXXXXX')).toBe(true);
    expect(validChatWebhook('slack', 'https://hooks.slack.com.evil.com/services/T000/B000/XXXX')).toBe(false);
    expect(validChatWebhook('slack', 'http://hooks.slack.com/services/T000/B000/XXXXXXXX')).toBe(false);
    expect(validChatWebhook('slack', 'https://user:pw@hooks.slack.com/services/T000/B000/XXXXXXXX')).toBe(false);
    expect(validChatWebhook('slack', 'https://evil.com/services/T000')).toBe(false);
    expect(validChatWebhook('teams', 'https://prod-12.centralindia.logic.azure.com/workflows/abc/triggers/manual/paths/invoke?sig=x')).toBe(true);
    expect(validChatWebhook('teams', 'https://default123.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/abc')).toBe(true);
    expect(validChatWebhook('teams', 'https://logic.azure.com.evil.io/workflows/abc')).toBe(false);
    expect(validChatWebhook('teams', 'https://169.254.169.254/latest')).toBe(false);
    expect(validChatWebhook('slack', 'http://localhost:4597/slack/hook', 'http://localhost:4597')).toBe(true);
    expect(validChatWebhook('slack', 'http://localhost:4597.evil.com/x', 'http://localhost:4597')).toBe(false);
  });
  it('escapes text from people', () => {
    expect(slackEscape('<!channel> & <http://x|y>')).toBe('&lt;!channel&gt; &amp; &lt;http://x|y&gt;');
    expect(teamsEscape('[click](http://evil) **b** <img>')).toBe('\\[click\\]\\(http://evil\\) \\*\\*b\\*\\* img');
  });
  it('reads commands', () => {
    expect(parseChatCommand('')).toEqual({ kind: 'help' });
    expect(parseChatCommand('<at>UBOS</at> link ab-cd 2345')).toEqual({ kind: 'link', code: 'ABCD2345' });
    expect(parseChatCommand('ticket #12')).toEqual({ kind: 'ticket', number: 12 });
    expect(parseChatCommand('ticket x')).toEqual({ kind: 'help' });
    expect(parseChatCommand('Ravi Kumar')).toEqual({ kind: 'lead', query: 'Ravi Kumar' });
    expect(parseChatCommand('find 98111')).toEqual({ kind: 'lead', query: '98111' });
    expect(parseChatCommand('TASKS')).toEqual({ kind: 'tasks' });
    expect(validLinkCode('ABCD2345')).toBe(true);
    expect(validLinkCode('ABCD234O')).toBe(false);
  });
});
