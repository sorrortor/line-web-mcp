import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { loginCookie, startTestApp } from "./helpers.ts";
import { LineOaSession } from "../src/line/oa.ts";
import { LineSession } from "../src/line/session.ts";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

describe("In-chat Notes and Photo Albums", () => {
  it("lists notes and serves disk-cached note media with download header", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      // Before login -> 503
      const pre = await fetch(`${app.baseUrl}/api/chats/c-group-1/notes`);
      assert.equal(pre.status, 503);

      app.line.state = "ready";
      app.line.mockNotes.set("c-group-1", [
        {
          id: "note-1",
          authorMid: "u-alice",
          authorName: "Alice",
          authorAvatarUrl: "/api/avatar/u-alice",
          createdTime: 1797400000000,
          updatedTime: 1797400000000,
          text: "สรุปประชุมวันนี้",
          media: [
            {
              objectId: "oid_note_1",
              serviceName: "privnote",
              obsNamespace: "post",
              type: "PHOTO",
              width: 800,
              height: 600,
              url: "/api/note-media/privnote/post/oid_note_1",
              downloadUrl: "/api/note-media/privnote/post/oid_note_1?download=1",
            },
          ],
          likeCount: 2,
          commentCount: 1,
        },
      ]);

      const res = await fetch(`${app.baseUrl}/api/chats/c-group-1/notes`);
      assert.equal(res.status, 200);
      const data = (await res.json()) as { notes: Array<{ id: string; text: string; media: Array<{ url: string; downloadUrl: string }> }> };
      assert.equal(data.notes.length, 1);
      assert.equal(data.notes[0].text, "สรุปประชุมวันนี้");

      // Media proxy
      const imgRes = await fetch(`${app.baseUrl}${data.notes[0].media[0].url}`);
      assert.equal(imgRes.status, 200);
      assert.equal(imgRes.headers.get("content-type"), "image/png");
      assert.equal(imgRes.headers.get("cache-control"), "private, max-age=86400");
      const etag = imgRes.headers.get("etag");
      assert.ok(etag);
      const buf = Buffer.from(await imgRes.arrayBuffer());
      assert.equal(buf[0], 0x89);
      assert.equal(buf[1], 0x50);

      // 304 on ETag match
      const cached = await fetch(`${app.baseUrl}${data.notes[0].media[0].url}`, {
        headers: { "If-None-Match": etag! },
      });
      assert.equal(cached.status, 304);

      // Download mode
      const dlRes = await fetch(`${app.baseUrl}${data.notes[0].media[0].downloadUrl}`);
      assert.equal(dlRes.status, 200);
      assert.match(dlRes.headers.get("content-disposition") || "", /^attachment; filename="line-note-/);
    } finally {
      await app.close();
    }
  });

  it("lists albums, lists album photos, and serves disk-cached album media", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      app.line.mockAlbums.set("c-group-1", [
        {
          id: "alb-100",
          chatId: "c-group-1",
          title: "ทริปเชียงใหม่",
          photoCount: 1,
          createdTime: 1797400000000,
          updatedTime: 1797400000000,
          coverUrl: "/api/album-media/c-group-1/alb-100/oid_alb_1.jpg?prefix=album/a",
          coverOid: "oid_alb_1.jpg",
          coverPrefix: "album/a",
        },
      ]);
      app.line.mockAlbumPhotos.set("c-group-1:alb-100", [
        {
          id: "photo-1",
          oid: "oid_alb_1.jpg",
          prefix: "album/a",
          resourceType: "IMAGE",
          width: 1080,
          height: 720,
          createdTime: 1797400000000,
          shotTime: 1797400000000,
          authorMid: "u-alice",
          authorName: "Alice",
          url: "/api/album-media/c-group-1/alb-100/oid_alb_1.jpg?prefix=album/a",
          downloadUrl: "/api/album-media/c-group-1/alb-100/oid_alb_1.jpg?prefix=album/a&download=1",
        },
      ]);

      const albumsRes = await fetch(`${app.baseUrl}/api/chats/c-group-1/albums`);
      assert.equal(albumsRes.status, 200);
      const albumsData = (await albumsRes.json()) as { albums: Array<{ id: string; title: string }> };
      assert.equal(albumsData.albums.length, 1);
      assert.equal(albumsData.albums[0].title, "ทริปเชียงใหม่");

      const photosRes = await fetch(`${app.baseUrl}/api/chats/c-group-1/albums/alb-100`);
      assert.equal(photosRes.status, 200);
      const photosData = (await photosRes.json()) as { photos: Array<{ url: string; downloadUrl: string }> };
      assert.equal(photosData.photos.length, 1);

      const dlRes = await fetch(`${app.baseUrl}${photosData.photos[0].downloadUrl}`);
      assert.equal(dlRes.status, 200);
      assert.equal(dlRes.headers.get("cache-control"), "private, max-age=86400");
      assert.match(dlRes.headers.get("content-disposition") || "", /^attachment; filename="line-album-/);
    } finally {
      await app.close();
    }
  });

  it("handles local-keep-memo and LINE OA accounts gracefully with Thai notice", async () => {
    const app = await startTestApp({ localNoAuth: true });
    try {
      app.line.state = "ready";
      const kmNotes = await fetch(`${app.baseUrl}/api/chats/local-keep-memo/notes`);
      assert.equal(kmNotes.status, 200);
      const kmNotesData = (await kmNotes.json()) as { notes: unknown[]; notice: string };
      assert.equal(kmNotesData.notes.length, 0);
      assert.ok(kmNotesData.notice.includes("Keep Memo"));

      const kmAlbums = await fetch(`${app.baseUrl}/api/chats/local-keep-memo/albums`);
      assert.equal(kmAlbums.status, 200);
      const kmAlbumsData = (await kmAlbums.json()) as { albums: unknown[]; notice: string };
      assert.equal(kmAlbumsData.albums.length, 0);
      assert.ok(kmAlbumsData.notice.includes("Keep Memo"));

      const oa = new LineOaSession(app.db, "/tmp/lwm-oa-notes-test", {
        accountId: "oa-test",
        name: "Test OA",
        channelAccessToken: "tok",
        channelSecret: "sec",
      });
      const oaNotes = await oa.listChatNotes("u-1");
      assert.equal(oaNotes.notes.length, 0);
      assert.ok(oaNotes.notice && oaNotes.notice.includes("LINE OA"));

      const oaAlbums = await oa.listChatAlbums("u-1");
      assert.equal(oaAlbums.albums.length, 0);
      assert.ok(oaAlbums.notice && oaAlbums.notice.includes("LINE OA"));
    } finally {
      await app.close();
    }
  });

  it("renders Notes and Albums header buttons and modals in app HTML", async () => {
    const app = await startTestApp();
    try {
      const cookie = await loginCookie(app);
      const res = await fetch(`${app.baseUrl}/`, { headers: { Cookie: cookie } });
      assert.equal(res.status, 200);
      const html = await res.text();
      assert.ok(html.includes('id="open-notes-btn"'));
      assert.ok(html.includes('id="open-albums-btn"'));
      assert.ok(html.includes('id="notes-modal"'));
      assert.ok(html.includes('id="albums-modal"'));
      assert.ok(html.includes('id="lightbox-download"'));
    } finally {
      await app.close();
    }
  });

  it("resolves 1-on-1 u... chatId to o... OTOGROUP id via otoaccount/sync.json for notes and albums", async () => {
    const dir = mkdtempSync(join(tmpdir(), "lwm-oto-test-"));
    const app = await startTestApp({ localNoAuth: true });
    try {
      const session = new LineSession(app.db, dir, 1);
      const fetchedUrls: string[] = [];
      const fetchedHeaders: Array<Record<string, string>> = [];
      const getPhotosCalls: Array<{ chatId: string; albumId: string }> = [];
      const downloadCalls: Array<{ chatId: string; albumId: string; oid: string }> = [];

      const fakeClient = {
        base: {
          endpoint: "legy.example.test",
          authToken: "tok-auth",
          profile: { mid: "u_me_123" },
          request: { getHeader: () => ({ "x-line-application": "ANDROIDSECONDARY" }) },
          channel: {
            approveChannelAndIssueChannelToken: async () => ({ channelAccessToken: "note-tok" }),
          },
          moa: {
            getAlbumChannelToken: async () => "moa-tok",
            clearAlbumChannelToken: () => {},
            getPhotos: async (opts: { chatId: string; albumId: string }) => {
              getPhotosCalls.push({ chatId: opts.chatId, albumId: opts.albumId });
              return {
                code: 0,
                result: {
                  photos: [
                    {
                      photoId: "p1",
                      obsResourceId: { svc: "album", sid: "a", oid: "oid_oto_1" },
                      resourceType: "IMAGE",
                      width: 640,
                      height: 480,
                      createUserMid: "u_friend_1",
                      createTime: 1797400000000,
                    },
                  ],
                },
              };
            },
            downloadPhoto: async (opts: { chatId: string; albumId: string; oid: string }) => {
              downloadCalls.push({ chatId: opts.chatId, albumId: opts.albumId, oid: opts.oid });
              return Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
            },
          },
          fetch: async (url: string, init?: { headers?: Record<string, string> }) => {
            fetchedUrls.push(url);
            fetchedHeaders.push(init?.headers || {});
            if (url.includes("/otoaccount/sync.json")) {
              return new Response(
                JSON.stringify({
                  code: 0,
                  result: {
                    updated: [{ userMid: "u_friend_1", groupId: "o_friend_1" }],
                    deleted: [],
                  },
                }),
                { status: 200 },
              );
            }
            if (url.includes("/post/list.json")) {
              assert.ok(url.includes("homeId=o_friend_1"), "Expected o_friend_1 homeId, got " + url);
              return new Response(
                JSON.stringify({
                  code: 0,
                  result: {
                    feeds: [
                      {
                        post: {
                          postInfo: { postId: "n1", createdTime: 1797400000000, updatedTime: 1797400000000 },
                          userInfo: { mid: "u_friend_1", nickname: "Fear" },
                          contents: { text: "โน้ต 1 ต่อ 1" },
                        },
                      },
                    ],
                  },
                }),
                { status: 200 },
              );
            }
            if (url.includes("/ext/album/api/v6/albums")) {
              assert.equal(init?.headers?.["X-Line-Chat-Id"], "o_friend_1");
              return new Response(
                JSON.stringify({
                  code: 0,
                  result: {
                    albums: [
                      {
                        albumId: "alb_oto_1",
                        title: "อัลบั้ม 1 ต่อ 1",
                        photoCount: 1,
                        createTime: 1797400000000,
                        updateTime: 1797400000000,
                        recentObsResourceInfos: [{ obsResourceId: { svc: "album", sid: "a", oid: "oid_oto_1" } }],
                      },
                    ],
                  },
                }),
                { status: 200 },
              );
            }
            return new Response(JSON.stringify({ code: 404 }), { status: 404 });
          },
        },
      };

      (session as unknown as { client: unknown; mid: string }).client = fakeClient;
      (session as unknown as { client: unknown; mid: string; state: string }).mid = "u_me_123";
      (session as unknown as { state: string }).state = "ready";

      const notes = await session.listChatNotes("u_friend_1");
      assert.equal(notes.notice, null);
      assert.equal(notes.notes.length, 1);
      assert.equal(notes.notes[0].text, "โน้ต 1 ต่อ 1");

      const albums = await session.listChatAlbums("u_friend_1");
      assert.equal(albums.notice, null);
      assert.equal(albums.albums.length, 1);
      assert.equal(albums.albums[0].title, "อัลบั้ม 1 ต่อ 1");
      assert.equal(albums.albums[0].chatId, "u_friend_1");

      const photos = await session.listAlbumPhotos("u_friend_1", "alb_oto_1");
      assert.equal(photos.photos.length, 1);
      assert.deepEqual(getPhotosCalls, [{ chatId: "o_friend_1", albumId: "alb_oto_1" }]);

      const dl = await session.ensureAlbumPhoto({ chatId: "u_friend_1", albumId: "alb_oto_1", oid: "oid_oto_1" });
      assert.equal(dl.mime, "image/png");
      assert.deepEqual(downloadCalls, [{ chatId: "o_friend_1", albumId: "alb_oto_1", oid: "oid_oto_1" }]);

      // Unknown 1-on-1 chat with no OTO group returns clean empty list without error
      const emptyNotes = await session.listChatNotes("u_no_oto_yet");
      assert.deepEqual(emptyNotes, { notes: [], notice: null });
      const emptyAlbums = await session.listChatAlbums("u_no_oto_yet");
      assert.deepEqual(emptyAlbums, { albums: [], notice: null });

      // otoaccount/sync.json was cached and only called once
      const syncCalls = fetchedUrls.filter((u) => u.includes("/otoaccount/sync.json"));
      assert.equal(syncCalls.length, 1);
    } finally {
      await app.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

