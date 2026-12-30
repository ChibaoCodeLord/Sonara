import {
  Artist,
  Album,
  Track,
  TrackArtist,
  AlbumTrack,
  AlbumArtist,
  Genre,
  AdminAuditLog,
} from '../../models/index.js';
import { text, objectId, integer, boolean, choice, idList, pagination, escapeRegex } from '../../utils/validation.js';
import { ApiError } from '../../utils/apiError.js';
import { transaction } from '../../utils/transaction.js';
import { pageInfo, slugify } from '../catalog/catalogBrowse.service.js';
import { enrichTracks } from '../media/track.service.js';
import { touchCatalog } from './moderation.service.js';
import { jsonArray } from './adminMetadata.service.js';
export function imageURL(value) {
  const v = text(value, 'image_url', { min: 0, max: 2000 });
  if (!v || /^\/uploads\/[a-z\d._-]+$/i.test(v)) return v;
  try {
    const u = new URL(v);
    if (u.protocol === 'https:' && !u.username && !u.password) return u.href;
  } catch {}
  throw new ApiError(400, 'Ảnh cần URL HTTPS hoặc file upload hợp lệ.');
}
const revisionCheck = (row, body) => {
  if (
    body.expected_revision !== undefined &&
    integer(body.expected_revision, 'expected_revision', { min: 0, max: Number.MAX_SAFE_INTEGER }) !==
      (row.revision || 0)
  )
    throw new ApiError(409, 'Bản ghi đã thay đổi. Hãy tải lại.');
};
export async function entities(kind, query) {
  const isArtist = kind === 'artist',
    Model = isArtist ? Artist : Album,
    Link = isArtist ? TrackArtist : AlbumTrack,
    key = isArtist ? 'artist_id' : 'album_id';
  const { page, limit } = pagination(query),
    filter = {};
  if (query.q)
    filter[isArtist ? 'name' : 'title'] = { $regex: escapeRegex(text(query.q, 'q', { max: 200 })), $options: 'i' };
  const [rows, total] = await Promise.all([
    Model.find(filter)
      .sort(isArtist ? { name: 1, _id: 1 } : { title: 1, _id: 1 })
      .skip((page - 1) * limit)
      .limit(limit)
      .lean(),
    Model.countDocuments(filter),
  ]);
  const counts = await Link.aggregate([
    { $match: { [key]: { $in: rows.map((r) => r._id) } } },
    { $group: { _id: '$' + key, tracks: { $addToSet: '$track_id' } } },
  ]);
  const map = new Map(counts.map((r) => [String(r._id), r.tracks.length]));
  return {
    items: rows.map((r) => ({
      ...r,
      id: String(r._id),
      revision: r.revision || 0,
      tracks_count: map.get(String(r._id)) || 0,
    })),
    pagination: pageInfo(total, page, limit),
  };
}
export async function entityDetail(kind, id, query = {}) {
  const isArtist = kind === 'artist',
    Model = isArtist ? Artist : Album,
    Link = isArtist ? TrackArtist : AlbumTrack,
    key = isArtist ? 'artist_id' : 'album_id';
  const row = await Model.findById(objectId(id)).lean();
  if (!row) throw new ApiError(404, 'Không tìm thấy bản ghi.');
  const links = await Link.find({ [key]: row._id })
      .sort(isArtist ? { _id: 1 } : { disc_number: 1, track_number: 1, _id: 1 })
      .lean(),
    { page, limit } = pagination(query, 20);
  const pageLinks = links.slice((page - 1) * limit, page * limit),
    tracks = await Track.find({ _id: { $in: pageLinks.map((l) => l.track_id) } }).lean(),
    map = new Map(tracks.map((t) => [String(t._id), t]));
  const credits = !isArtist
    ? await AlbumArtist.find({ album_id: row._id }).populate('artist_id', 'name image_url').lean()
    : [];
  return {
    ...row,
    id: String(row._id),
    revision: row.revision || 0,
    artists: credits.filter((c) => c.artist_id).map((c) => ({ ...c.artist_id, id: String(c.artist_id._id) })),
    tracks: await enrichTracks(pageLinks.map((l) => map.get(String(l.track_id))).filter(Boolean)),
    track_orders: !isArtist
      ? links.map((l) => ({ song_id: String(l.track_id), track_number: l.track_number, disc_number: l.disc_number }))
      : undefined,
    pagination: pageInfo(links.length, page, limit),
  };
}
export async function editEntity(user, kind, id, body) {
  const isArtist = kind === 'artist',
    Model = isArtist ? Artist : Album,
    update = {};
  for (const [field, max] of isArtist
    ? [
        ['name', 120],
        ['biography', 5000],
      ]
    : [
        ['title', 200],
        ['label', 200],
      ])
    if (body[field] !== undefined)
      update[field] = text(body[field], field, { min: field === 'biography' || field === 'label' ? 0 : 1, max });
  if (isArtist) {
    if (body.image_url !== undefined) update.image_url = imageURL(body.image_url);
    if (body.verified !== undefined) update.verified = boolean(body.verified, 'verified');
  } else {
    if (body.cover_url !== undefined) update.cover_url = imageURL(body.cover_url);
    if (body.album_type !== undefined)
      update.album_type = choice(body.album_type, 'album_type', ['album', 'single', 'compilation', 'ep']);
    if (body.release_date !== undefined) {
      if (body.release_date === null || body.release_date === '') update.release_date = null;
      else {
        const v = text(body.release_date, 'release_date', { min: 10, max: 10 });
        const d = new Date(v);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== v)
          throw new ApiError(400, 'Ngày phát hành không hợp lệ.');
        update.release_date = d;
      }
    }
    if (body.release_date_precision !== undefined)
      update.release_date_precision = choice(body.release_date_precision, 'release_date_precision', [
        'day',
        'month',
        'year',
      ]);
  }
  const artistIds = !isArtist && body.artist_ids !== undefined ? idList(body.artist_ids, 'artist_ids', 20) : null;
  const orders =
    !isArtist && body.track_orders !== undefined
      ? jsonArray(body.track_orders, 'track_orders', 1000).map((r) => {
          if (!r) throw new ApiError(400, 'Thứ tự bài không hợp lệ.');
          return {
            song_id: objectId(r.song_id),
            track_number: integer(r.track_number, 'track_number', { min: 0, max: 1000 }),
            disc_number: integer(r.disc_number, 'disc_number', { fallback: 1, min: 1, max: 100 }),
          };
        })
      : null;
  if (!Object.keys(update).length && !artistIds && !orders) throw new ApiError(400, 'Không có trường cập nhật hợp lệ.');
  return transaction(async (session) => {
    let row = id ? await Model.findById(objectId(id)).session(session) : null;
    if (id && !row) throw new ApiError(404, 'Không tìm thấy bản ghi.');
    if (row) revisionCheck(row, body);
    const before = row?.toObject() || null;
    if (!row) {
      if (!update[isArtist ? 'name' : 'title']) throw new ApiError(400, 'Tên là bắt buộc.');
      row = new Model(update);
    } else row.set(update);
    row.revision = (row.revision || 0) + 1;
    await row.save({ session });
    if (isArtist) {
      const links = await TrackArtist.find({ artist_id: row._id }).select('track_id').session(session),
        tracks = await Track.find({ _id: { $in: links.map((l) => l.track_id) } }).session(session);
      for (const track of tracks) {
        let changed = false;
        const artists = (track.catalog_metadata?.artists || []).map((a) => {
          if (String(a.id) === String(row._id) || (before && a.name === before.name)) {
            changed = true;
            return { ...a, name: row.name, image_url: row.image_url };
          }
          return a;
        });
        if (changed) {
          track.catalog_metadata = { ...track.catalog_metadata, artists };
          track.revision = (track.revision || 0) + 1;
          await track.save({ session });
        }
      }
    } else {
      if (artistIds) {
        if ((await Artist.countDocuments({ _id: { $in: artistIds } }).session(session)) !== artistIds.length)
          throw new ApiError(400, 'Artist ID không tồn tại.');
        await AlbumArtist.deleteMany({ album_id: row._id }, { session });
        if (artistIds.length)
          await AlbumArtist.insertMany(
            artistIds.map((artist_id) => ({ album_id: row._id, artist_id, credit_kind: 'admin_corrected' })),
            { session },
          );
      }
      if (orders) {
        const links = await AlbumTrack.find({ album_id: row._id }).session(session);
        if (
          links.length !== orders.length ||
          new Set(orders.map((r) => String(r.song_id))).size !== orders.length ||
          links.some((l) => !orders.some((r) => String(r.song_id) === String(l.track_id)))
        )
          throw new ApiError(400, 'Thứ tự phải chứa chính xác các bài của album.');
        if (orders.length)
          await AlbumTrack.bulkWrite(
            orders.map((r) => ({
              updateOne: {
                filter: { album_id: row._id, track_id: r.song_id },
                update: { $set: { track_number: r.track_number, disc_number: r.disc_number } },
              },
            })),
            { session },
          );
      }
      const links = await AlbumTrack.find({ album_id: row._id }).session(session),
        tracks = await Track.find({ _id: { $in: links.map((l) => l.track_id) } }).session(session);
      for (const track of tracks)
        if (track.catalog_metadata?.album) {
          track.catalog_metadata = {
            ...track.catalog_metadata,
            album: { ...track.catalog_metadata.album, title: row.title, cover_url: row.cover_url },
          };
          track.revision = (track.revision || 0) + 1;
          await track.save({ session });
        }
    }
    await touchCatalog(session);
    await AdminAuditLog.create(
      [
        {
          actor_id: user._id,
          action: (isArtist ? 'ARTIST_' : 'ALBUM_') + (id ? 'UPDATED' : 'CREATED'),
          target_id: row._id,
          target_type: kind,
          before,
          after: row.toObject(),
        },
      ],
      { session },
    );
    return { id: String(row._id), revision: row.revision };
  });
}
export async function genreList() {
  const [assigned, managed] = await Promise.all([
    Track.aggregate([
      { $match: { genre: { $type: 'string', $ne: '' } } },
      { $group: { _id: '$genre', count: { $sum: 1 } } },
    ]),
    Genre.find().lean(),
  ]);
  const map = new Map(managed.map((g) => [g.slug, { ...g, id: String(g._id), tracks_count: 0, managed: true }]));
  for (const r of assigned) {
    const slug = slugify(r._id);
    if (!map.has(slug))
      map.set(slug, { id: slug, slug, name: r._id, active: true, revision: 0, tracks_count: 0, managed: false });
    map.get(slug).tracks_count += r.count;
  }
  return [...map.values()].sort((a, b) => a.name.localeCompare(b.name));
}
export async function editGenre(user, slug, body) {
  const name = body.name !== undefined ? text(body.name, 'name', { max: 80 }) : null,
    newSlug = name ? slugify(name) : slug;
  if (!newSlug) throw new ApiError(400, 'Tên thể loại cần ký tự chữ hoặc số.');
  if (body.active !== undefined) boolean(body.active, 'active');
  return transaction(async (session) => {
    let row = slug ? await Genre.findOne({ slug }).session(session) : null;
    const existingNames = slug
      ? (await Track.distinct('genre', {}).session(session)).filter((n) => typeof n === 'string' && slugify(n) === slug)
      : [];
    if (slug && !row && !existingNames.length) throw new ApiError(404, 'Không tìm thấy thể loại.');
    if (!row && !name) throw new ApiError(400, 'Tên là bắt buộc.');
    if (row) revisionCheck(row, body);
    if (await Genre.exists({ slug: newSlug, ...(row ? { _id: { $ne: row._id } } : {}) }).session(session))
      throw new ApiError(409, 'Slug thể loại đã tồn tại.');
    const before = row?.toObject() || { name: existingNames[0], slug };
    row = row || new Genre({ name: name || existingNames[0], slug: newSlug });
    if (name) {
      row.name = name;
      row.slug = newSlug;
    }
    if (body.active !== undefined) row.active = body.active;
    row.revision = (row.revision || 0) + 1;
    await row.save({ session });
    let affected = 0;
    if (name && existingNames.some((n) => n !== name)) {
      const result = await Track.updateMany(
        { genre: { $in: existingNames } },
        { $set: { genre: name }, $inc: { revision: 1 } },
        { session },
      );
      affected = result.modifiedCount;
    }
    await touchCatalog(session);
    await AdminAuditLog.create(
      [
        {
          actor_id: user._id,
          action: 'GENRE_UPDATED',
          target_id: row._id,
          target_type: 'genre',
          before,
          after: { ...row.toObject(), affected },
        },
      ],
      { session },
    );
    return { id: String(row._id), slug: row.slug, affected, revision: row.revision };
  });
}
