'use strict';

const db = require('./database');

function mapGalleryRow(row) {
  return {
    id: row.id,
    type: row.type,
    title: row.title,
    category: row.category,
    url: row.url,
    thumbnail: row.thumbnail || undefined,
    videoUrl: row.video_url || undefined,
    youtubeId: row.youtube_id || undefined,
    duration: row.duration || undefined,
    speaker: row.speaker || undefined,
    caption: row.caption,
    date: row.date || undefined,
    location: row.location || undefined,
    featured: Boolean(row.featured)
  };
}

function mapEventRow(row) {
  return {
    id: row.id,
    title: row.title,
    startDate: row.start_date,
    endDate: row.end_date || undefined,
    time: row.time,
    location: row.location,
    branchId: row.branch_id,
    description: row.description,
    category: row.category,
    isUpcoming: Boolean(row.is_upcoming),
    speaker: row.speaker
  };
}

function mapBranchRow(row) {
  return {
    id: row.id,
    name: row.name,
    branchName: row.branch_name || undefined,
    state: row.state,
    location: row.location,
    address: row.address || undefined,
    phone: row.phone || undefined,
    email: row.email || undefined,
    description: row.description,
    about: row.about || undefined,
    surroundings: row.surroundings || undefined,
    image: row.image,
    images: JSON.parse(row.images || '[]'),
    isHeadquarters: Boolean(row.is_headquarters),
    googleMapsUrl: row.google_maps_url || undefined,
    activities: JSON.parse(row.activities || '[]'),
    coordinates: { lat: row.lat, lng: row.lng }
  };
}

function mapYoutubeVideoRow(row) {
  return {
    id: row.id,
    youtubeId: row.youtube_id,
    title: row.title,
    category: row.category,
    duration: row.duration,
    speaker: row.speaker,
    views: row.views,
    date: row.date,
    thumbnail: row.thumbnail
  };
}

function mapChannelRow(row) {
  return {
    name: row.name,
    handle: row.handle,
    url: row.url,
    latestVideos: JSON.parse(row.latest_videos || '[]')
  };
}

function mapDiscourseRow(row) {
  return {
    id: row.id,
    title: row.title,
    category: row.category,
    speaker: row.speaker,
    description: row.description,
    thumbnail: row.thumbnail,
    youtubeId: row.youtube_id || undefined
  };
}

function mapGuruRow(row) {
  return {
    id: row.id,
    name: row.name,
    sanskritName: row.sanskrit_name || undefined,
    title: row.title,
    titleHindi: row.title_hindi || undefined,
    period: row.period,
    image: row.image,
    bio: row.bio,
    bioHindi: row.bio_hindi || undefined,
    keyTeachings: JSON.parse(row.key_teachings || '[]'),
    keyTeachingsHindi: JSON.parse(row.key_teachings_hindi || '[]'),
    quote: row.quote,
    quoteHindi: row.quote_hindi || undefined,
    order: row.sort_order,
    ...JSON.parse(row.extra_data || '{}')
  };
}

function mapBookRow(row) {
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    language: row.language,
    pages: row.pages,
    description: row.description,
    coverImage: row.cover_image,
    priceINR: row.price_inr ?? undefined,
    pdfSampleUrl: row.pdf_sample_url || undefined
  };
}

function mapTestimonialRow(row) {
  return {
    id: row.id,
    name: row.name,
    location: row.location,
    associationYears: row.association_years,
    quote: row.quote,
    fullStory: row.full_story,
    roleOrProfession: row.role_or_profession || undefined
  };
}

function mapFaqRow(row) {
  return {
    id: row.id,
    question: row.question,
    answer: row.answer,
    category: row.category
  };
}

function mapTeachingRow(row) {
  return {
    id: row.id,
    title: row.title,
    hindiTitle: row.hindi_title || undefined,
    bengaliTitle: row.bengali_title || undefined,
    subtitle: row.subtitle,
    shortDescription: row.short_description,
    fullDescription: row.full_description,
    iconName: row.icon_name || 'Sparkles',
    benefits: JSON.parse(row.benefits || '[]'),
    practiceOverview: row.practice_overview || ''
  };
}

function mapYoutubePlaylistRow(row) {
  return {
    id: row.id,
    playlistId: row.playlist_id,
    title: row.title,
    url: row.url,
    videoCount: row.video_count || 0,
    description: row.description || '',
    thumbnail: row.thumbnail || '',
    featuredVideoIds: JSON.parse(row.featured_video_ids || '[]')
  };
}

function mapHqPhotoRow(row) {
  return {
    id: row.id,
    title: row.title,
    caption: row.caption,
    description: row.description,
    category: row.category,
    imageUrl: row.image_url,
    alt: row.alt,
    aspectRatio: row.aspect_ratio || '4:3'
  };
}

function mapHqAlbumRow(row) {
  return {
    id: row.id,
    number: row.number,
    title: row.title,
    subtitle: row.subtitle,
    description: row.description,
    coverImage: row.cover_image,
    isVideo: Boolean(row.is_video),
    videoEmbedUrl: row.video_embed_url || undefined,
    videoLink: row.video_link || undefined
  };
}

function mapAudioTrackRow(row) {
  return {
    id: row.id,
    title: row.title,
    sanskritTitle: row.sanskrit_title,
    duration: row.duration,
    fileName: row.file_name,
    audioUrl: row.audio_url
  };
}

/**
 * Returns the complete public WebsiteDataPackage from SQLite.
 */
function getFullWebsitePackage() {
  const infoRow = db.prepare('SELECT data, updated_at FROM ashram_info WHERE id = 1').get();
  const noticesRows = db.prepare('SELECT text FROM notices ORDER BY sort_order ASC, id ASC').all();
  const galleryRows = db.prepare('SELECT * FROM gallery_items ORDER BY created_at DESC').all();
  const eventsRows = db.prepare('SELECT * FROM events ORDER BY start_date ASC').all();
  const branchesRows = db.prepare('SELECT * FROM branches ORDER BY is_headquarters DESC, rowid ASC').all();
  const videosRows = db.prepare('SELECT * FROM youtube_videos ORDER BY rowid ASC').all();
  const channelRow = db.prepare('SELECT * FROM channel_info WHERE id = 1').get();
  const discoursesRows = db.prepare('SELECT * FROM discourses ORDER BY rowid ASC').all();
  const gurusRows = db.prepare('SELECT * FROM guru_parampara ORDER BY sort_order ASC').all();
  const booksRows = db.prepare('SELECT * FROM books ORDER BY rowid ASC').all();
  const testimonialsRows = db.prepare('SELECT * FROM testimonials ORDER BY rowid ASC').all();
  const faqsRows = db.prepare('SELECT * FROM faqs ORDER BY rowid ASC').all();
  const teachingsRows = db.prepare('SELECT * FROM teachings ORDER BY sort_order ASC, rowid ASC').all();
  const playlistsRows = db.prepare('SELECT * FROM youtube_playlists ORDER BY sort_order ASC, rowid ASC').all();
  const hqPhotosRows = db.prepare('SELECT * FROM hq_photos ORDER BY sort_order ASC, rowid ASC').all();
  const hqAlbumsRows = db.prepare('SELECT * FROM hq_landmark_albums ORDER BY sort_order ASC, rowid ASC').all();
  const audioTracksRows = db.prepare('SELECT * FROM audio_tracks ORDER BY sort_order ASC, rowid ASC').all();

  return {
    ashramInfo: infoRow ? JSON.parse(infoRow.data) : null,
    notices: noticesRows.map((r) => r.text),
    galleryItems: galleryRows.map(mapGalleryRow),
    events: eventsRows.map(mapEventRow),
    branches: branchesRows.map(mapBranchRow),
    youtubeVideos: videosRows.map(mapYoutubeVideoRow),
    channelInfo: channelRow ? mapChannelRow(channelRow) : null,
    discourses: discoursesRows.map(mapDiscourseRow),
    guruParampara: gurusRows.map(mapGuruRow),
    books: booksRows.map(mapBookRow),
    testimonials: testimonialsRows.map(mapTestimonialRow),
    faqs: faqsRows.map(mapFaqRow),
    teachings: teachingsRows.map(mapTeachingRow),
    youtubePlaylists: playlistsRows.map(mapYoutubePlaylistRow),
    hqPhotos: hqPhotosRows.map(mapHqPhotoRow),
    hqLandmarkAlbums: hqAlbumsRows.map(mapHqAlbumRow),
    audioTracks: audioTracksRows.map(mapAudioTrackRow),
    lastUpdated: infoRow?.updated_at || new Date().toISOString()
  };
}

module.exports = {
  mapGalleryRow,
  mapEventRow,
  mapBranchRow,
  mapYoutubeVideoRow,
  mapChannelRow,
  mapDiscourseRow,
  mapGuruRow,
  mapBookRow,
  mapTestimonialRow,
  mapFaqRow,
  mapTeachingRow,
  mapYoutubePlaylistRow,
  mapHqPhotoRow,
  mapHqAlbumRow,
  mapAudioTrackRow,
  getFullWebsitePackage
};
