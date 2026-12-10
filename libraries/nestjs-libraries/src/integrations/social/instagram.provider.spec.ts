import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('@gitroom/helpers/utils/timer', () => ({
  timer: () => Promise.resolve(),
}));

import { InstagramProvider } from '@gitroom/nestjs-libraries/integrations/social/instagram.provider';
import { BadBody } from '@gitroom/nestjs-libraries/integrations/social.abstract';

const ACCOUNT_ID = '17841400000000000';
const MEDIA_ID = '18101296274473119';
const MESSAGE = '¿De qué año es tu edificio? Con el año basta';

const rejected = JSON.stringify({
  error: {
    message: 'Your Instagram comment was not added',
    type: 'OAuthException',
    code: 20,
    error_subcode: 1772107,
    error_user_title: 'Instagram Comment Not Added',
  },
});

const json = (body: unknown, status = 200) =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), {
    status,
  });

const integration = { profile: 'ladrilloyley' } as any;

const comment = () =>
  new InstagramProvider().comment(
    ACCOUNT_ID,
    MEDIA_ID,
    undefined,
    'page-token___user-token',
    [{ id: 'comment-post', message: MESSAGE, settings: {} as any, media: [] }],
    integration
  );

describe('InstagramProvider.comment', () => {
  let calls: { method: string; url: string }[];
  let commentsOnMedia: any[];
  let postResponse: Response | (() => Response);

  beforeEach(() => {
    calls = [];
    commentsOnMedia = [];
    postResponse = json({ id: 'new-comment' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, options: RequestInit = {}) => {
        const method = options.method || 'GET';
        calls.push({ method, url });

        if (method === 'POST') {
          return typeof postResponse === 'function'
            ? postResponse()
            : postResponse;
        }
        if (url.includes(`/${MEDIA_ID}/comments?`)) {
          return json({ data: commentsOnMedia });
        }
        if (url.includes('fields=permalink')) {
          return json({ permalink: 'https://www.instagram.com/reel/abc/' });
        }
        throw new Error(`unexpected ${method} ${url}`);
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const posts = () => calls.filter((c) => c.method === 'POST');
  const reads = () =>
    calls.filter(
      (c) => c.method === 'GET' && c.url.includes(`/${MEDIA_ID}/comments?`)
    );

  it('publishes a comment Meta accepts as before, without reading the comments', async () => {
    const [result] = await comment();

    expect(result).toEqual({
      id: 'comment-post',
      postId: 'new-comment',
      releaseURL: 'https://www.instagram.com/reel/abc/',
      status: 'success',
    });
    expect(posts()).toHaveLength(1);
    expect(reads()).toHaveLength(0);
  });

  it('reports success when Meta answers 1772107 but the comment is on the media', async () => {
    postResponse = () => json(rejected, 400);
    commentsOnMedia = [
      { id: 'someone-else', text: 'otra cosa', from: { id: '1' } },
      { id: 'published-anyway', text: MESSAGE, from: { id: ACCOUNT_ID } },
    ];

    const [result] = await comment();

    expect(result.status).toBe('success');
    expect(result.postId).toBe('published-anyway');
    expect(posts()).toHaveLength(1);
  });

  it('matches by username and ignores differences in whitespace', async () => {
    postResponse = () => json(rejected, 400);
    commentsOnMedia = [
      {
        id: 'published-anyway',
        text: `  ${MESSAGE.replace(' ', '\n')} `,
        username: 'ladrilloyley',
      },
    ];

    const [result] = await comment();

    expect(result.postId).toBe('published-anyway');
  });

  it('waits for the comment to become readable', async () => {
    postResponse = () => json(rejected, 400);
    let read = 0;
    vi.mocked(fetch).mockImplementation(async (url: any, options: any = {}) => {
      const method = options.method || 'GET';
      calls.push({ method, url });
      if (method === 'POST') {
        return json(rejected, 400);
      }
      if (url.includes(`/${MEDIA_ID}/comments?`)) {
        read++;
        return json({
          data:
            read < 2
              ? []
              : [{ id: 'late', text: MESSAGE, from: { id: ACCOUNT_ID } }],
        });
      }
      return json({ permalink: 'https://www.instagram.com/reel/abc/' });
    });

    const [result] = await comment();

    expect(result.postId).toBe('late');
    expect(reads()).toHaveLength(2);
    expect(posts()).toHaveLength(1);
  });

  it('keeps the error when the comment is not on the media, and never sends it again', async () => {
    postResponse = () => json(rejected, 400);
    commentsOnMedia = [
      // same text from somebody else is not ours
      { id: 'copycat', text: MESSAGE, from: { id: '99' }, username: 'otro' },
    ];

    await expect(comment()).rejects.toBeInstanceOf(BadBody);
    await expect(comment()).rejects.toThrow(
      'Instagram did not add the comment'
    );
    expect(reads()).toHaveLength(6);
    expect(posts()).toHaveLength(2);
  });

  it('does not look for the comment on other errors', async () => {
    postResponse = () =>
      json(
        JSON.stringify({ error: { message: 'Something else', code: 1 } }),
        400
      );

    await expect(comment()).rejects.toBeInstanceOf(BadBody);
    expect(reads()).toHaveLength(0);
    expect(posts()).toHaveLength(1);
  });
});
