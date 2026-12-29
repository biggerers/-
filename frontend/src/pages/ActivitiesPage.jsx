import React, { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarDays, Camera, ChevronDown, ChevronLeft, ChevronRight, Clock3, ImagePlus, LocateFixed, LoaderCircle, MapPin, Pencil, Play, Plus, RotateCcw, Send, Sparkles, Trash2, X } from 'lucide-react';
import { api, getToken } from '../api.js';
import { cn, date } from '../utils.js';
import { Avatar, Button, EmptyState, FriendsIcon, IconButton, Modal, PageLoading } from '../components/UI.jsx';
import '../activity-compose.css';

const pad = value => String(value).padStart(2, '0');
const isTestUser = user => String(user?.account || '').trim().toLowerCase() === 'test';
const todayInShanghai = () => {
  const shifted = new Date(Date.now() + 8 * 3600000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
};

const formatActivityDate = value => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  const shifted = new Date(parsed.getTime() + 8 * 3600000);
  const year = shifted.getUTCFullYear();
  const currentYear = new Date(Date.now() + 8 * 3600000).getUTCFullYear();
  return `${year === currentYear ? '' : `${year}年`}${shifted.getUTCMonth() + 1}月${shifted.getUTCDate()}日`;
};

const toShanghaiDateTimeInput = value => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  const shifted = new Date(parsed.getTime() + 8 * 3600000);
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
};

const toIsoFromInput = value => {
  const raw = String(value || '').trim();
  if (!raw) return '';
  const normalized = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(raw) ? `${raw}:00+08:00` : `${raw}+08:00`;
  const parsed = new Date(normalized);
  return Number.isNaN(parsed.getTime()) ? '' : parsed.toISOString();
};

const mapUrlOf = activity => {
  if (activity.latitude == null || activity.longitude == null) return '';
  return `https://uri.amap.com/marker?position=${activity.longitude},${activity.latitude}&name=${encodeURIComponent(activity.locationName || activity.title || '活动地点')}&src=tongchuang&coordinate=gaode&callnative=1`;
};

const locationTextOf = activity => {
  const name = String(activity?.locationName || '').trim();
  const address = String(activity?.address || '').trim();
  if (!address || name.includes(address)) return name;
  if (!name) return address;
  return `${name} · ${address}`;
};

const defaultActivityTime = '14:00';
const ACTIVITY_TYPE_OPTIONS = ['运动', '桌游', '亲子游学', '读书会', '社交聚会', '娱乐休闲', '旅行'];
const DEFAULT_ACTIVITY_TYPE = ACTIVITY_TYPE_OPTIONS[0];
const OTHER_ACTIVITY_TYPE_VALUE = '__OTHER__';
const emptyForm = () => ({ title: '', type: DEFAULT_ACTIVITY_TYPE, customType: '', description: '', startsDate: todayInShanghai(), startsTime: defaultActivityTime, location: '' });
const emptyPostDraft = () => ({ content: '', files: [], video: null, appendPostId: null });
const POST_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const POST_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'];
const MAX_POST_VIDEO_BYTES = 50 * 1024 * 1024;
const MAX_ACTIVITY_IMAGES = 300;
const MAX_POST_IMAGES = 300;
const UPLOAD_BATCH_SIZE = 9;
const GALLERY_PREVIEW_LIMIT = 9;
const EDITOR_PREVIEW_LIMIT = 12;
const IMAGE_LOAD_CONCURRENCY = 6;
const IMAGE_CACHE_LIMIT = 180;
const AUTH_IMAGE_MARGIN = '360px 0px';
const LIST_IMAGE_WIDTH = 480;
const POSTER_IMAGE_WIDTH = 800;
const withImageWidth = (url, width) => {
  if (!url || url.startsWith('blob:') || url.startsWith('data:')) return url;
  return `${url}${url.includes('?') ? '&' : '?'}w=${width}`;
};
const thumbnailUrl = url => withImageWidth(url, LIST_IMAGE_WIDTH);
const posterThumbnailUrl = url => withImageWidth(url, POSTER_IMAGE_WIDTH);

const HEART_SHAPE = 'M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z';
const Heart3D = ({ filled, size = 17 }) => {
  const uid = useId().replace(/[^a-zA-Z0-9_-]/g, '');
  const bodyId = `heart-body-${uid}`;
  const shadeId = `heart-shade-${uid}`;
  const glossId = `heart-gloss-${uid}`;
  const rimId = `heart-rim-${uid}`;
  const tone = filled ? { deep: '#8e0f36', rim: '#7a0c2d' } : { deep: '#7f95aa', rim: '#7b91a6' };
  return <svg className="activity-like-heart" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    <defs>
      <linearGradient id={bodyId} x1="4.2" y1="2.8" x2="19.2" y2="22" gradientUnits="userSpaceOnUse">
        {filled ? <>
          <stop offset="0" stopColor="#ffc0d1" />
          <stop offset="0.34" stopColor="#ff6f95" />
          <stop offset="0.68" stopColor="#f23d6d" />
          <stop offset="1" stopColor="#b51745" />
        </> : <>
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="0.45" stopColor="#dbe8f2" />
          <stop offset="1" stopColor="#a8bccf" />
        </>}
      </linearGradient>
      <radialGradient id={shadeId} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(16.4 17.9) rotate(-125) scale(8.4 9.2)">
        <stop offset="0" stopColor={tone.deep} stopOpacity=".42" />
        <stop offset="1" stopColor={tone.deep} stopOpacity="0" />
      </radialGradient>
      <radialGradient id={glossId} cx="0" cy="0" r="1" gradientUnits="userSpaceOnUse" gradientTransform="translate(8.1 6.4) rotate(-25) scale(6.2 3.7)">
        <stop offset="0" stopColor="#ffffff" stopOpacity=".92" />
        <stop offset=".55" stopColor="#ffffff" stopOpacity=".3" />
        <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
      </radialGradient>
      <linearGradient id={rimId} x1="6" y1="3.2" x2="17.5" y2="21" gradientUnits="userSpaceOnUse">
        <stop offset="0" stopColor="#ffffff" stopOpacity=".85" />
        <stop offset=".45" stopColor="#ffffff" stopOpacity=".12" />
        <stop offset="1" stopColor={tone.rim} stopOpacity=".35" />
      </linearGradient>
    </defs>
    <path d={HEART_SHAPE} fill={`url(#${bodyId})`} />
    <path d={HEART_SHAPE} fill={`url(#${shadeId})`} />
    <path d={HEART_SHAPE} fill={`url(#${glossId})`} />
    <path d={HEART_SHAPE} fill="none" stroke={`url(#${rimId})`} strokeWidth=".7" />
    <ellipse cx="7.7" cy="6.9" rx="1.7" ry=".8" transform="rotate(-28 7.7 6.9)" fill="#ffffff" opacity=".85" />
    <ellipse cx="6.6" cy="8.4" rx=".55" ry=".5" fill="#ffffff" opacity=".7" />
  </svg>;
};
const adjustActivityLikers = (likers, userId, delta, displayName) => {
  const list = Array.isArray(likers) ? likers : [];
  if (!list.some(liker => liker.id === userId)) {
    return delta > 0 ? [...list, { id: userId, displayName: displayName || '同窗', count: delta }] : list;
  }
  return list
    .map(liker => liker.id === userId ? { ...liker, count: Math.max(0, Number(liker.count || 0) + delta) } : liker)
    .filter(liker => Number(liker.count || 0) > 0);
};
const ActivityLikeButton = ({ activity, onLike }) => {
  const [pulse, setPulse] = useState(0);
  const [bursts, setBursts] = useState([]);
  const burstSeq = useRef(0);
  const burstTimers = useRef(new Set());
  useEffect(() => () => {
    burstTimers.current.forEach(clearTimeout);
    burstTimers.current.clear();
  }, []);
  const handleClick = () => {
    setPulse(value => value + 1);
    const id = (burstSeq.current += 1);
    const offset = ((id * 37) % 17) - 8;
    setBursts(list => [...list.slice(-6), { id, offset }]);
    const timer = setTimeout(() => {
      burstTimers.current.delete(timer);
      setBursts(list => list.filter(item => item.id !== id));
    }, 880);
    burstTimers.current.add(timer);
    onLike(activity);
  };
  return <button
    type="button"
    className={cn('activity-like', activity.likedByMe && 'liked')}
    onClick={handleClick}
    aria-label={`为活动「${activity.title}」点赞`}
    title="点赞，可连续点击累加"
  >
    <span key={pulse} className={cn('activity-like-icon', pulse > 0 && 'is-popping')}>
      <Heart3D filled={Boolean(activity.likedByMe)} />
    </span>
    <span className="activity-like-count">{activity.likeCount || 0}</span>
    {bursts.map(item => <span key={item.id} className="activity-like-burst" style={{ marginLeft: `${item.offset}px` }} aria-hidden="true">+1</span>)}
  </button>;
};

const authImageCache = new Map();
const authImageQueue = [];
let authImageActive = 0;
let authImageToken = getToken() || '';
const authImageKeyOf = url => `${authImageToken}|${url}`;
const revokeImageEntry = entry => {
  if (entry.objectUrl) URL.revokeObjectURL(entry.objectUrl);
  entry.objectUrl = '';
};
const trimAuthImageCache = () => {
  if (authImageCache.size <= IMAGE_CACHE_LIMIT) return;
  const idle = [...authImageCache.values()]
    .filter(entry => entry.refs <= 0 && !entry.loading)
    .sort((a, b) => a.lastUsed - b.lastUsed);
  for (const entry of idle) {
    if (authImageCache.size <= IMAGE_CACHE_LIMIT) break;
    revokeImageEntry(entry);
    authImageCache.delete(entry.key);
  }
};
const syncAuthImageToken = () => {
  const token = getToken() || '';
  if (token === authImageToken) return;
  authImageToken = token;
  authImageQueue.length = 0;
  for (const entry of authImageCache.values()) {
    revokeImageEntry(entry);
    entry.waiters.splice(0).forEach(waiter => waiter.reject(new Error('IMAGE_SESSION_CHANGED')));
  }
  authImageCache.clear();
};
const scheduleAuthImageQueue = () => {
  while (authImageActive < IMAGE_LOAD_CONCURRENCY && authImageQueue.length) {
    const job = authImageQueue.shift();
    const entry = authImageCache.get(job.key);
    if (!entry || entry !== job.entry) continue;
    entry.queued = false;
    if (entry.refs <= 0) {
      authImageCache.delete(job.key);
      entry.waiters.splice(0).forEach(waiter => waiter.reject(new Error('IMAGE_CANCELLED')));
      continue;
    }
    entry.loading = true;
    authImageActive += 1;
    const token = authImageToken;
    fetch(job.url, { headers: { Authorization: `Bearer ${token}` } })
      .then(response => response.ok ? response.blob() : Promise.reject(new Error('图片加载失败')))
      .then(blob => {
        const objectUrl = URL.createObjectURL(blob);
        if (authImageCache.get(job.key) === entry) {
          entry.objectUrl = objectUrl;
          entry.loading = false;
          entry.waiters.splice(0).forEach(waiter => waiter.resolve(objectUrl));
        } else {
          URL.revokeObjectURL(objectUrl);
        }
      })
      .catch(error => {
        entry.loading = false;
        if (authImageCache.get(job.key) === entry) authImageCache.delete(job.key);
        entry.waiters.splice(0).forEach(waiter => waiter.reject(error));
      })
      .finally(() => {
        authImageActive -= 1;
        trimAuthImageCache();
        scheduleAuthImageQueue();
      });
  }
};
const acquireAuthImage = (url, priority = false) => {
  syncAuthImageToken();
  const key = authImageKeyOf(url);
  let entry = authImageCache.get(key);
  if (entry && entry.refs <= 0 && !entry.objectUrl && !entry.waiters.length && !entry.queued && !entry.loading) {
    authImageCache.delete(key);
    entry = null;
  }
  if (!entry) {
    entry = { key, url, refs: 0, objectUrl: '', waiters: [], queued: false, loading: false, lastUsed: Date.now() };
    authImageCache.set(key, entry);
  }
  entry.refs += 1;
  entry.lastUsed = Date.now();
  if (entry.objectUrl) return Promise.resolve(entry.objectUrl);
  return new Promise((resolve, reject) => {
    entry.waiters.push({ resolve, reject });
    if (!entry.queued && !entry.loading) {
      entry.queued = true;
      const job = { key, url, entry };
      if (priority) authImageQueue.unshift(job);
      else authImageQueue.push(job);
      scheduleAuthImageQueue();
    }
  });
};
const releaseAuthImage = url => {
  if (!url) return;
  syncAuthImageToken();
  const entry = authImageCache.get(authImageKeyOf(url));
  if (!entry) return;
  entry.refs = Math.max(0, entry.refs - 1);
  entry.lastUsed = Date.now();
  trimAuthImageCache();
};

function AuthImage({ url, alt, className, onClick, eager = false, priority = false, errorText = '加载失败', onError, onLoad }) {
  const [inView, setInView] = useState(Boolean(eager));
  const [src, setSrc] = useState('');
  const [failed, setFailed] = useState(false);
  const observerRef = useRef(null);
  const callbacksRef = useRef({ onError, onLoad });
  callbacksRef.current = { onError, onLoad };
  useEffect(() => { if (eager) setInView(true); }, [eager]);
  const setRootNode = useCallback(node => {
    if (observerRef.current) {
      observerRef.current.disconnect();
      observerRef.current = null;
    }
    if (!node || eager) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver(entries => {
      const entry = entries[0];
      if (entry) setInView(entry.isIntersecting);
    }, { rootMargin: AUTH_IMAGE_MARGIN });
    observerRef.current = observer;
    observer.observe(node);
  }, [eager]);
  useEffect(() => () => { if (observerRef.current) observerRef.current.disconnect(); }, []);
  useEffect(() => {
    if (!url || !inView) {
      setSrc('');
      setFailed(false);
      return undefined;
    }
    let active = true;
    setSrc('');
    setFailed(false);
    acquireAuthImage(url, priority)
      .then(objectUrl => {
        if (!active) return;
        setSrc(objectUrl);
        callbacksRef.current.onLoad?.();
      })
      .catch(() => {
        if (!active) return;
        setSrc('');
        setFailed(true);
        callbacksRef.current.onError?.();
      });
    return () => {
      active = false;
      releaseAuthImage(url);
    };
  }, [url, inView, priority]);
  if (failed) {
    return <span ref={setRootNode} className={cn(className, 'activity-image-error')} role="img" aria-label={`${alt || '图片'}加载失败`} title="图片加载失败" onClick={onClick}>{errorText}</span>;
  }
  return <img ref={setRootNode} className={cn(className, !src && 'activity-image-loading')} src={src || undefined} alt={src ? alt : ''} onClick={onClick} draggable={false} />;
}

function ExpandableText({ text, className, lines = 4, moreLabel = '展开全文', lessLabel = '收起' }) {
  const content = String(text ?? '');
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const textRef = useRef(null);
  useLayoutEffect(() => {
    setExpanded(false);
    setOverflowing(false);
  }, [content, lines]);
  useLayoutEffect(() => {
    const node = textRef.current;
    if (!node || expanded) return undefined;
    const measure = () => {
      const next = node.scrollHeight > node.clientHeight + 1;
      setOverflowing(current => current === next ? current : next);
    };
    measure();
    let observer = null;
    if (typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(measure);
      observer.observe(node);
    }
    window.addEventListener('resize', measure);
    return () => {
      if (observer) observer.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, [content, lines, expanded]);
  if (!content.trim()) return null;
  return <div className="expandable-block">
    <div ref={textRef} className={cn(className, 'expandable-text', !expanded && 'is-collapsed')} style={{ '--clamp-lines': lines }}>{content}</div>
    {(overflowing || expanded) && <button type="button" className="expandable-toggle" aria-expanded={expanded} onClick={() => setExpanded(value => !value)}>{expanded ? lessLabel : moreLabel}</button>}
  </div>;
}

function AuthVideo({ url }) {
  const [src, setSrc] = useState('');
  const [loading, setLoading] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => { setSrc(''); setLoading(false); setFailed(false); }, [url]);
  useEffect(() => () => { if (src.startsWith('blob:')) URL.revokeObjectURL(src); }, [src]);
  const load = () => {
    if (src || loading) return;
    setLoading(true); setFailed(false);
    fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then(response => response.ok ? response.blob() : Promise.reject(new Error('视频加载失败')))
      .then(blob => setSrc(URL.createObjectURL(blob)))
      .catch(() => setFailed(true))
      .finally(() => setLoading(false));
  };
  if (src) return <video className="activity-moment-video" src={src} controls autoPlay playsInline preload="metadata" />;
  return <button type="button" className="activity-video-trigger" onClick={load} disabled={loading}>
    <span className="activity-video-play"><Play size={15} fill="currentColor" /></span>
    <span>{loading ? '视频加载中…' : failed ? '视频加载失败，点击重试' : '点击播放视频'}</span>
  </button>;
}

function Lightbox({ data, onClose, onStep }) {
  const [imageAttempt, setImageAttempt] = useState(0);
  const [imageFailed, setImageFailed] = useState(false);
  const currentUrl = data?.images?.[data.index]?.url || '';
  useEffect(() => {
    setImageAttempt(0);
    setImageFailed(false);
  }, [currentUrl]);
  useEffect(() => {
    if (!data) return undefined;
    const onKey = event => {
      if (event.key === 'Escape') onClose();
      if (event.key === 'ArrowLeft') onStep(-1);
      if (event.key === 'ArrowRight') onStep(1);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [data, onClose, onStep]);
  if (!data) return null;
  const current = data.images[data.index] || {};
  return createPortal(<div className="activity-lightbox" role="dialog" aria-modal="true" aria-label="查看活动照片" onClick={onClose}>
    <button type="button" className="activity-lightbox-close" onClick={onClose} aria-label="关闭大图"><X size={22} /></button>
    {data.images.length > 1 && <button type="button" className="activity-lightbox-nav prev" onClick={event => { event.stopPropagation(); onStep(-1); }} aria-label="上一张"><ChevronLeft size={26} /></button>}
    <div className="activity-lightbox-stage" onClick={event => event.stopPropagation()}>
      <AuthImage key={`${current.url}-${imageAttempt}`} url={current.url} alt={current.alt || '活动照片'} className="activity-lightbox-image" eager priority errorText="" onError={() => setImageFailed(true)} onLoad={() => setImageFailed(false)} />
      {imageFailed && <button type="button" className="activity-lightbox-retry" onClick={() => { setImageFailed(false); setImageAttempt(value => value + 1); }}>图片加载失败，点击重试</button>}
      <div className="activity-lightbox-caption">{current.alt || '活动回忆'}{data.images.length > 1 ? ` · ${data.index + 1}/${data.images.length}` : ''}</div>
    </div>
    {data.images.length > 1 && <button type="button" className="activity-lightbox-nav next" onClick={event => { event.stopPropagation(); onStep(1); }} aria-label="下一张"><ChevronRight size={26} /></button>}
  </div>, document.body);
}

export default function ActivitiesPage({ bootstrap, notify }) {
  const me = bootstrap.user;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [expandedHistoryType, setExpandedHistoryType] = useState('');
  const [editor, setEditor] = useState(null);
  const [form, setForm] = useState(emptyForm());
  const [posterFile, setPosterFile] = useState(null);
  const [posterPreview, setPosterPreview] = useState('');
  const [removePoster, setRemovePoster] = useState(false);
  const [existingImages, setExistingImages] = useState([]);
  const [newFiles, setNewFiles] = useState([]);
  const [editorGalleryExpanded, setEditorGalleryExpanded] = useState(false);
  const [geo, setGeo] = useState(null);
  const [locating, setLocating] = useState(false);
  const [uploadStatus, setUploadStatus] = useState('');
  const [saving, setSaving] = useState(false);
  const [postDrafts, setPostDrafts] = useState({});
  const [openComposers, setOpenComposers] = useState({});
  const [postBusy, setPostBusy] = useState('');
  const [postUploadNote, setPostUploadNote] = useState(null);
  const [expandedPostDrafts, setExpandedPostDrafts] = useState({});
  const [lightbox, setLightbox] = useState(null);
  const draftPreviewsRef = useRef({ posterPreview: '', newFiles: [], postDrafts: {} });
  const postFileInputsRef = useRef({});
  const memoryLongPressTimerRef = useRef(null);
  const memoryLongPressTriggeredRef = useRef(false);
  const geoSeqRef = useRef(0);

  useEffect(() => {
    draftPreviewsRef.current = { posterPreview, newFiles, postDrafts };
  });
  useEffect(() => () => {
    clearTimeout(memoryLongPressTimerRef.current);
    const current = draftPreviewsRef.current;
    if (current.posterPreview.startsWith('blob:')) URL.revokeObjectURL(current.posterPreview);
    current.newFiles.forEach(item => URL.revokeObjectURL(item.preview));
    Object.values(current.postDrafts || {}).forEach(draft => {
      (draft.files || []).forEach(item => URL.revokeObjectURL(item.preview));
      if (draft.video?.preview) URL.revokeObjectURL(draft.video.preview);
    });
  }, []);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    try { setData(await api('/api/activities')); }
    catch (err) { notify(err.message, 'error'); }
    finally { if (!silent) setLoading(false); }
  }, [notify]);
  useEffect(() => { load(); }, [load]);

  const thisWeekList = useMemo(() => data?.thisWeek || [], [data]);
  const upcomingList = useMemo(() => data?.upcoming || [], [data]);
  const pastList = useMemo(() => data?.past || [], [data]);
  const lastPast = pastList[0] || null;
  const historyGroups = useMemo(() => {
    const groups = new Map();
    pastList.slice(1).forEach(activity => {
      const type = activity.type || DEFAULT_ACTIVITY_TYPE;
      if (!groups.has(type)) groups.set(type, { type, items: [] });
      groups.get(type).items.push(activity);
    });
    return Array.from(groups.values()).map(group => ({
      ...group,
      items: group.items.slice().sort((a, b) => new Date(b.startsAt).getTime() - new Date(a.startsAt).getTime())
    }));
  }, [pastList]);
  const historyTotal = useMemo(() => historyGroups.reduce((total, group) => total + group.items.length, 0), [historyGroups]);
  const hotTotal = thisWeekList.length + (lastPast ? 1 : 0) + upcomingList.length;
  const activityTypeOptions = useMemo(() => {
    const custom = (data?.types || []).filter(type => typeof type === 'string' && type && type !== '其他类型' && !ACTIVITY_TYPE_OPTIONS.includes(type));
    return [...ACTIVITY_TYPE_OPTIONS, ...Array.from(new Set(custom))];
  }, [data]);

  const clearEditorDrafts = () => {
    if (posterPreview.startsWith('blob:')) URL.revokeObjectURL(posterPreview);
    newFiles.forEach(item => URL.revokeObjectURL(item.preview));
    setPosterFile(null); setPosterPreview(''); setRemovePoster(false); setNewFiles([]); setExistingImages([]);
  };
  const closeEditor = () => {
    if (saving) return;
    clearEditorDrafts();
    geoSeqRef.current += 1;
    setLocating(false);
    setGeo(null);
    setEditorGalleryExpanded(false);
    setUploadStatus('');
    setEditor(null);
  };
  const openCreate = () => {
    if (isTestUser(me) || data?.canPublish === false) return;
    clearEditorDrafts();
    geoSeqRef.current += 1;
    setLocating(false);
    setGeo(null);
    setEditorGalleryExpanded(false);
    setUploadStatus('');
    setForm(emptyForm());
    setEditor({ mode: 'create', activity: null });
  };
  const openEdit = activity => {
    if (!activity?.canManage || isTestUser(me)) return;
    clearEditorDrafts();
    geoSeqRef.current += 1;
    setLocating(false);
    setGeo(activity.latitude != null && activity.longitude != null ? { latitude: activity.latitude, longitude: activity.longitude, source: 'existing' } : null);
    setEditorGalleryExpanded(false);
    setUploadStatus('');
    const startsInput = toShanghaiDateTimeInput(activity.startsAt);
    const existingType = activity.type || DEFAULT_ACTIVITY_TYPE;
    const isKnownType = activityTypeOptions.includes(existingType);
    setForm({
      title: activity.title || '',
      type: isKnownType ? existingType : OTHER_ACTIVITY_TYPE_VALUE,
      customType: isKnownType ? '' : existingType,
      description: activity.description || '',
      startsDate: startsInput.slice(0, 10),
      startsTime: startsInput.slice(11, 16) || defaultActivityTime,
      location: locationTextOf(activity)
    });
    setExistingImages((activity.images || []).map(image => ({ ...image, removed: false })));
    setEditor({ mode: 'edit', activity });
  };
  const choosePoster = file => {
    if (posterPreview.startsWith('blob:')) URL.revokeObjectURL(posterPreview);
    setPosterFile(file || null);
    setPosterPreview(file ? URL.createObjectURL(file) : '');
    if (file) setRemovePoster(false);
  };
  const toggleExistingImage = index => setExistingImages(current => current.map(image => image.index === index ? { ...image, removed: !image.removed } : image));
  const removeNewFile = index => setNewFiles(current => {
    const target = current[index];
    if (target) URL.revokeObjectURL(target.preview);
    return current.filter((_, i) => i !== index);
  });
  const chooseAttachments = fileList => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const keptExisting = existingImages.filter(image => !image.removed).length;
    const remaining = Math.max(0, MAX_ACTIVITY_IMAGES - keptExisting - newFiles.length);
    const accepted = files.slice(0, remaining);
    if (accepted.length < files.length) notify(`活动照片附件最多 ${MAX_ACTIVITY_IMAGES} 张，已保留前面的图片`, 'error');
    if (!accepted.length) return;
    setNewFiles(current => [...current, ...accepted.map(file => ({ file, preview: URL.createObjectURL(file) }))]);
  };
  const updateLocation = value => {
    setForm(current => ({ ...current, location: value }));
    setGeo(current => current?.source === 'existing' ? null : current);
  };
  const locateCurrentPosition = () => {
    if (locating) return;
    if (!navigator.geolocation) {
      notify('当前浏览器不支持定位，请直接填写地点', 'error');
      return;
    }
    geoSeqRef.current += 1;
    const seq = geoSeqRef.current;
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      position => {
        if (geoSeqRef.current !== seq) return;
        const latitude = Number(position.coords.latitude);
        const longitude = Number(position.coords.longitude);
        if (!Number.isFinite(latitude) || !Number.isFinite(longitude)) {
          setLocating(false);
          notify('定位结果无效，请直接填写地点', 'error');
          return;
        }
        setGeo({ latitude, longitude, source: 'device' });
        setForm(current => current.location.trim() ? current : { ...current, location: '当前位置' });
        setLocating(false);
        notify('已附上地图位置');
      },
      () => {
        if (geoSeqRef.current !== seq) return;
        setLocating(false);
        notify('无法获取当前位置，请检查定位权限或直接填写地点', 'error');
      },
      { enableHighAccuracy: true, timeout: 8000, maximumAge: 60000 }
    );
  };
  const clearGeo = () => {
    geoSeqRef.current += 1;
    setLocating(false);
    setGeo(null);
  };

  const uploadActivityImages = async (activityId, items, startOffset, total) => {
    let uploaded = startOffset;
    for (let offset = 0; offset < items.length; offset += UPLOAD_BATCH_SIZE) {
      const batch = items.slice(offset, offset + UPLOAD_BATCH_SIZE);
      setUploadStatus(`正在上传活动照片 ${uploaded}/${total}…`);
      const batchBody = new FormData();
      batch.forEach(item => batchBody.append('images', item.file, item.file.name || 'activity.jpg'));
      try { await api(`/api/activities/${activityId}/images`, { method: 'POST', body: batchBody }); }
      catch (err) { err.uploadedCount = uploaded; throw err; }
      uploaded += batch.length;
    }
    return uploaded;
  };

  const saveActivity = async event => {
    event.preventDefault();
    if (!editor || saving) return;
    if (isTestUser(me) || data?.canPublish === false) { notify('测试账号仅可查看活动内容', 'error'); return; }
    const { title, type, customType, description, location, startsDate, startsTime } = form;
    const activityType = type === OTHER_ACTIVITY_TYPE_VALUE ? customType.trim() : type;
    const locationText = location.trim();
    if (!title.trim() || !activityType || !description.trim() || !locationText || !startsDate) { notify('请补全活动主题、类型、时间、地点和介绍', 'error'); return; }
    const iso = toIsoFromInput(`${startsDate}T${startsTime || defaultActivityTime}`);
    if (!iso) { notify('活动时间格式不正确', 'error'); return; }
    if (existingImages.filter(image => !image.removed).length + newFiles.length > MAX_ACTIVITY_IMAGES) { notify(`活动照片附件最多 ${MAX_ACTIVITY_IMAGES} 张`, 'error'); return; }
    setSaving(true);
    setUploadStatus('');
    let failedUploads = 0;
    let uploadErrorMessage = '';
    try {
      const body = new FormData();
      body.append('title', title.trim());
      body.append('type', activityType);
      body.append('description', description.trim());
      body.append('startsAt', iso);
      body.append('locationName', locationText);
      body.append('address', '');
      if (geo && geo.latitude != null && geo.longitude != null) {
        body.append('latitude', String(geo.latitude));
        body.append('longitude', String(geo.longitude));
      } else if (editor.mode === 'edit' && (editor.activity.latitude != null || editor.activity.longitude != null)) {
        body.append('latitude', '');
        body.append('longitude', '');
      }
      if (posterFile) body.append('poster', posterFile, posterFile.name || 'poster.jpg');
      if (removePoster) body.append('removePoster', 'true');
      let saved;
      if (editor.mode === 'create') {
        const firstBatch = newFiles.slice(0, UPLOAD_BATCH_SIZE);
        firstBatch.forEach(item => body.append('attachments', item.file, item.file.name || 'activity.jpg'));
        setUploadStatus(newFiles.length > UPLOAD_BATCH_SIZE ? `正在发布活动（照片 0/${newFiles.length}）…` : '正在发布活动…');
        saved = await api('/api/activities', { method: 'POST', body });
        if (newFiles.length > firstBatch.length) {
          try { await uploadActivityImages(saved.id, newFiles.slice(firstBatch.length), firstBatch.length, newFiles.length); }
          catch (err) {
            failedUploads = newFiles.length - (err.uploadedCount ?? firstBatch.length);
            uploadErrorMessage = err.message;
          }
        }
      } else {
        setUploadStatus('正在保存活动信息…');
        saved = await api(`/api/activities/${editor.activity.id}`, { method: 'PUT', body });
        const removedIndexes = existingImages.filter(image => image.removed).map(image => image.index).sort((a, b) => b - a);
        for (const index of removedIndexes) {
          try { await api(`/api/activities/${editor.activity.id}/images/${index}`, { method: 'DELETE' }); }
          catch (err) { notify(`部分图片移除失败：${err.message}`, 'error'); }
        }
        if (newFiles.length) {
          try { await uploadActivityImages(saved.id, newFiles, 0, newFiles.length); }
          catch (err) {
            failedUploads = newFiles.length - (err.uploadedCount ?? 0);
            uploadErrorMessage = err.message;
          }
        }
      }
      clearEditorDrafts();
      geoSeqRef.current += 1;
      setLocating(false);
      setGeo(null);
      setEditorGalleryExpanded(false);
      setUploadStatus('');
      setEditor(null);
      if (failedUploads > 0) notify(`活动「${saved.title}」已保存，但还有 ${failedUploads} 张照片未上传成功${uploadErrorMessage ? `（${uploadErrorMessage}）` : ''}，请编辑活动继续补充`, 'error');
      else notify(editor.mode === 'edit' ? `活动「${saved.title}」已更新` : `活动「${saved.title}」已发布`);
      await load(true);
    } catch (err) {
      setUploadStatus('');
      notify(err.message, 'error');
    } finally { setSaving(false); }
  };
  const removeActivity = async activity => {
    if (!window.confirm(`确定删除活动「${activity.title}」吗？回忆记录、图片和视频也会一并移除。`)) return;
    try {
      await api(`/api/activities/${activity.id}`, { method: 'DELETE' });
      notify(`活动「${activity.title}」已删除`);
      await load(true);
    } catch (err) { notify(err.message, 'error'); }
  };

  const updatePostDraft = (activityId, updater) => setPostDrafts(current => {
    const existing = current[activityId] || emptyPostDraft();
    return { ...current, [activityId]: updater(existing) };
  });
  const selectPostMedia = (activityId, fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return false;
    const draft = postDrafts[activityId] || emptyPostDraft();
    const imageFiles = [];
    let unsupportedFile = false;
    files.forEach(file => {
      if (POST_IMAGE_TYPES.includes(file.type)) imageFiles.push(file);
      else if (!POST_VIDEO_TYPES.includes(file.type)) unsupportedFile = true;
    });
    const acceptedImages = imageFiles.slice(0, Math.max(0, MAX_POST_IMAGES - draft.files.length));
    const videoFiles = files.filter(file => POST_VIDEO_TYPES.includes(file.type));
    const oversizedVideo = videoFiles.some(file => file.size > MAX_POST_VIDEO_BYTES);
    const usableVideos = videoFiles.filter(file => file.size <= MAX_POST_VIDEO_BYTES);
    const videoFile = usableVideos[0] || null;
    if (acceptedImages.length < imageFiles.length) notify(`每条回忆最多添加 ${MAX_POST_IMAGES} 张图片`, 'error');
    if (oversizedVideo) notify('单个视频不能超过 50 MB', 'error');
    if (usableVideos.length > 1) notify('每条回忆最多添加 1 个视频', 'error');
    if (unsupportedFile) notify('仅支持 JPG、PNG、WebP 图片或 MP4、WebM、MOV 视频', 'error');
    if (!acceptedImages.length && !videoFile) return false;
    const imageItems = acceptedImages.map(file => ({ file, preview: URL.createObjectURL(file) }));
    const videoItem = videoFile ? { file: videoFile, preview: URL.createObjectURL(videoFile) } : null;
    updatePostDraft(activityId, current => {
      if (videoItem && current.video?.preview) URL.revokeObjectURL(current.video.preview);
      return { ...current, files: [...current.files, ...imageItems], video: videoItem || current.video };
    });
    return true;
  };
  const removePostFile = (activityId, index) => updatePostDraft(activityId, current => {
    const target = current.files[index];
    if (target) URL.revokeObjectURL(target.preview);
    return { ...current, files: current.files.filter((_, i) => i !== index) };
  });
  const removePostVideo = activityId => updatePostDraft(activityId, current => {
    if (current.video?.preview) URL.revokeObjectURL(current.video.preview);
    return { ...current, video: null };
  });
  const submitPost = async activity => {
    const activityId = activity.id;
    const draft = postDrafts[activityId] || emptyPostDraft();
    const content = draft.content.trim();
    const video = draft.video;
    const resumePostId = draft.appendPostId || '';
    if (resumePostId) {
      if (!draft.files.length && !video) {
        notify('没有待继续上传的内容，草稿已清空');
        setPostDrafts(current => ({ ...current, [activityId]: emptyPostDraft() }));
        setExpandedPostDrafts(current => ({ ...current, [activityId]: false }));
        setOpenComposers(current => ({ ...current, [activityId]: false }));
        return;
      }
    } else if (!content && !draft.files.length && !video) {
      notify('请填写回忆内容或至少选择图片、视频', 'error');
      return;
    }
    if (postBusy) return;
    setPostBusy(activityId);
    setPostUploadNote({ activityId, text: resumePostId ? '正在继续上传…' : '正在发布回忆…' });
    const existingPostIds = new Set((activity.posts || []).map(post => post.id));
    const totalImages = draft.files.length;
    const progress = { uploaded: 0 };
    let createdPostId = resumePostId;
    let videoUploaded = false;
    const uploadRemainingImages = async postId => {
      const items = draft.files.slice(progress.uploaded);
      for (let offset = 0; offset < items.length; offset += UPLOAD_BATCH_SIZE) {
        const batch = items.slice(offset, offset + UPLOAD_BATCH_SIZE);
        setPostUploadNote({ activityId, text: `正在上传图片 ${progress.uploaded + 1}-${progress.uploaded + batch.length}/${totalImages}…` });
        const body = new FormData();
        batch.forEach(item => body.append('images', item.file, item.file.name || 'activity-photo.jpg'));
        await api(`/api/activities/${activityId}/posts/${postId}/images`, { method: 'POST', body });
        progress.uploaded += batch.length;
      }
    };
    try {
      if (resumePostId) {
        await uploadRemainingImages(resumePostId);
        if (video) {
          setPostUploadNote({ activityId, text: '正在上传视频…' });
          const videoBody = new FormData();
          videoBody.append('video', video.file, video.file.name || 'activity-video.mp4');
          await api(`/api/activities/${activityId}/posts/${resumePostId}/videos`, { method: 'POST', body: videoBody });
          videoUploaded = true;
        }
      } else if (!draft.files.length && !video) {
        await api(`/api/activities/${activityId}/posts`, { method: 'POST', body: { content } });
      } else {
        const firstBatch = draft.files.slice(0, UPLOAD_BATCH_SIZE);
        const body = new FormData();
        body.append('content', content);
        firstBatch.forEach(item => body.append('images', item.file, item.file.name || 'activity-photo.jpg'));
        if (video) body.append('videos', video.file, video.file.name || 'activity-video.mp4');
        const created = await api(`/api/activities/${activityId}/posts`, { method: 'POST', body });
        videoUploaded = Boolean(video);
        if (totalImages > firstBatch.length) {
          const newPost = (created.posts || []).find(post => post.isMine && !existingPostIds.has(post.id)) || (created.posts || []).find(post => !existingPostIds.has(post.id));
          if (!newPost?.id) throw new Error('回忆已提交，但未能定位新记录，请刷新活动列表查看');
          createdPostId = newPost.id;
          progress.uploaded = firstBatch.length;
          await uploadRemainingImages(createdPostId);
        }
      }
      draft.files.forEach(item => URL.revokeObjectURL(item.preview));
      if (video?.preview) URL.revokeObjectURL(video.preview);
      setPostDrafts(current => ({ ...current, [activityId]: emptyPostDraft() }));
      setExpandedPostDrafts(current => ({ ...current, [activityId]: false }));
      setOpenComposers(current => ({ ...current, [activityId]: false }));
      notify(resumePostId ? '剩余回忆内容已上传完成' : '回忆记录已补充');
      await load(true);
    } catch (err) {
      if (createdPostId) {
        const remainingFiles = draft.files.slice(progress.uploaded);
        draft.files.slice(0, progress.uploaded).forEach(item => URL.revokeObjectURL(item.preview));
        const videoPending = Boolean(video && !videoUploaded);
        if (!videoPending && video?.preview) URL.revokeObjectURL(video.preview);
        const pendingCount = remainingFiles.length + (videoPending ? 1 : 0);
        if (pendingCount > 0) {
          setPostDrafts(current => ({
            ...current,
            [activityId]: { content: '', files: remainingFiles, video: videoPending ? video : null, appendPostId: createdPostId }
          }));
          notify(`回忆已发布，剩余 ${pendingCount} 项未上传，已保留在草稿中，可点击「继续上传」重试`, 'error');
        } else {
          setPostDrafts(current => ({ ...current, [activityId]: emptyPostDraft() }));
          setExpandedPostDrafts(current => ({ ...current, [activityId]: false }));
          setOpenComposers(current => ({ ...current, [activityId]: false }));
        }
      } else {
        notify(err.message, 'error');
      }
    } finally {
      setPostBusy('');
      setPostUploadNote(null);
    }
  };
  const removePost = async (activity, post) => {
    if (!window.confirm('确定删除这条回忆记录吗？')) return;
    try {
      await api(`/api/activities/${activity.id}/posts/${post.id}`, { method: 'DELETE' });
      notify('回忆记录已删除');
      await load(true);
    } catch (err) { notify(err.message, 'error'); }
  };
  const patchActivityLike = (id, updater) => setData(current => {
    if (!current) return current;
    const patch = list => (list || []).map(item => item.id === id ? { ...item, ...updater(item) } : item);
    return { ...current, thisWeek: patch(current.thisWeek), upcoming: patch(current.upcoming), past: patch(current.past) };
  });
  const likeActivity = async activity => {
    const wasLiked = Boolean(activity.likedByMe);
    patchActivityLike(activity.id, item => ({
      likeCount: Number(item.likeCount || 0) + 1,
      likedByMe: true,
      likers: adjustActivityLikers(item.likers, me.id, 1, me.displayName)
    }));
    try {
      const result = await api(`/api/activities/${activity.id}/like`, { method: 'POST' });
      patchActivityLike(activity.id, item => {
        const optimisticCount = Number(item.likeCount || 0);
        const serverCount = Number(result.likeCount || 0);
        if (serverCount < optimisticCount) return { likedByMe: true };
        return {
          likeCount: serverCount,
          likedByMe: true,
          likers: Array.isArray(result.likers) ? result.likers : item.likers
        };
      });
    } catch (err) {
      patchActivityLike(activity.id, item => {
        const nextCount = Math.max(0, Number(item.likeCount || 0) - 1);
        return {
          likeCount: nextCount,
          likedByMe: nextCount > Number(activity.likeCount || 0) ? true : wasLiked,
          likers: adjustActivityLikers(item.likers, me.id, -1, me.displayName)
        };
      });
      notify(err.message, 'error');
    }
  };
  const openMemoryTextComposer = activityId => {
    cancelMemoryLongPress();
    setOpenComposers(current => ({ ...current, [activityId]: true }));
  };
  const startMemoryLongPress = activityId => {
    memoryLongPressTriggeredRef.current = false;
    cancelMemoryLongPress();
    memoryLongPressTimerRef.current = setTimeout(() => {
      memoryLongPressTimerRef.current = null;
      memoryLongPressTriggeredRef.current = true;
      setOpenComposers(current => ({ ...current, [activityId]: true }));
    }, 480);
  };
  const cancelMemoryLongPress = () => {
    clearTimeout(memoryLongPressTimerRef.current);
    memoryLongPressTimerRef.current = null;
  };
  const openMemoryMediaPicker = activityId => {
    if (memoryLongPressTriggeredRef.current) {
      memoryLongPressTriggeredRef.current = false;
      return;
    }
    cancelMemoryLongPress();
    postFileInputsRef.current[activityId]?.click();
  };

  const openLightbox = (images, index, label) => setLightbox({
    images: images.map((image, idx) => ({ url: image.url, alt: image.alt || `${label || '活动照片'} ${idx + 1}` })),
    index
  });
  const stepLightbox = useCallback(delta => setLightbox(current => {
    if (!current || current.images.length < 2) return current;
    const next = (current.index + delta + current.images.length) % current.images.length;
    return { ...current, index: next };
  }), []);

  const renderActivity = activity => {
    const mapUrl = mapUrlOf(activity);
    const activityImages = activity.images || [];
    const gallery = [
      ...(activity.posterUrl ? [{ url: activity.posterUrl, alt: `${activity.title} 活动海报` }] : []),
      ...activityImages.map((image, index) => ({ url: image.url, alt: `${activity.title} 活动照片 ${index + 1}` }))
    ];
    const posterOffset = activity.posterUrl ? 1 : 0;
    const hasGalleryMore = activityImages.length > GALLERY_PREVIEW_LIMIT;
    const previewImages = hasGalleryMore ? activityImages.slice(0, GALLERY_PREVIEW_LIMIT) : activityImages;
    const draft = postDrafts[activity.id] || emptyPostDraft();
    const canViewMemories = activity.canViewMemories !== false;
    const draftExpanded = Boolean(expandedPostDrafts[activity.id]);
    const draftTotalItems = draft.files.length + (draft.video ? 1 : 0);
    const visibleDraftFiles = draftExpanded ? draft.files : draft.files.slice(0, EDITOR_PREVIEW_LIMIT);
    const visibleDraftVideo = draftExpanded || draft.files.length < EDITOR_PREVIEW_LIMIT ? draft.video : null;
    const hiddenDraftItems = draftTotalItems - visibleDraftFiles.length - (visibleDraftVideo ? 1 : 0);
    const postCount = (activity.posts || []).length;
    const composerOpen = Boolean(openComposers[activity.id]);
    const hasPostDraft = Boolean(draft.content.trim() || draft.files.length || draft.video || draft.appendPostId);
    const locationLabel = `${activity.locationName}${activity.address ? ` · ${activity.address}` : ''}`;
    const likers = Array.isArray(activity.likers) ? activity.likers : [];
    return <article className="activity-card" key={activity.id}>
      <div className="activity-card-head">
        <div className="activity-title-row">
          <h2>{activity.title}</h2>
          <time className="activity-date" dateTime={activity.startsAt}>{formatActivityDate(activity.startsAt)}</time>
        </div>
        {activity.canManage && <div className="activity-card-tools">
          <IconButton icon={Pencil} label={`编辑活动「${activity.title}」`} onClick={() => openEdit(activity)} />
          <IconButton icon={Trash2} label={`删除活动「${activity.title}」`} onClick={() => removeActivity(activity)} />
        </div>}
      </div>

      {activity.posterUrl && <button type="button" className="activity-poster" onClick={() => openLightbox(gallery, 0, `活动「${activity.title}」`)}>
        <AuthImage url={posterThumbnailUrl(activity.posterUrl)} alt={`${activity.title} 活动海报`} />
      </button>}

      <ExpandableText className="activity-description" lines={4}>{activity.description}</ExpandableText>

      {previewImages.length > 0 && <div className={cn('activity-gallery', `cols-${Math.min(3, previewImages.length)}`)}>
        {previewImages.map((image, index) => {
          const showMore = hasGalleryMore && index === GALLERY_PREVIEW_LIMIT - 1;
          return <button
            type="button"
            className={cn('activity-gallery-item', previewImages.length === 1 && 'cols-1')}
            key={image.index}
            aria-label={showMore ? `查看全部 ${gallery.length} 张照片` : `查看 ${activity.title} 活动照片 ${index + 1}`}
            onClick={() => openLightbox(gallery, posterOffset + index, `活动「${activity.title}」`)}
          >
            <AuthImage url={thumbnailUrl(image.url)} alt={`${activity.title} 活动照片 ${index + 1}`} />
            {showMore && <span className="activity-gallery-more"><Camera size={20} /><b>查看全部</b><small>共 {gallery.length} 张</small></span>}
          </button>;
        })}
      </div>}

      {canViewMemories && postCount > 0 && <section className="activity-moments">
        <div className="activity-moment-list">
          {(activity.posts || []).map(post => {
            const postImages = (post.images || []).map((image, index) => ({ url: image.url, alt: `${post.user?.displayName || '同窗'} 补充的活动图片 ${index + 1}` }));
            const hasPostMore = postImages.length > GALLERY_PREVIEW_LIMIT;
            const previewPostImages = hasPostMore ? postImages.slice(0, GALLERY_PREVIEW_LIMIT) : postImages;
            const postPhotoClass = postImages.length > GALLERY_PREVIEW_LIMIT ? GALLERY_PREVIEW_LIMIT : postImages.length;
            const postVideos = post.videos || [];
            return <div className="activity-moment" key={post.id}>
              <Avatar user={post.user} size="md" />
              <div className="activity-moment-body">
                <div className="activity-moment-head">
                  <div><b>{post.user?.displayName || '同窗'}</b><small>{date(post.createdAt, true)}</small></div>
                  {post.canDelete && <button type="button" className="text-button muted" onClick={() => removePost(activity, post)}>删除</button>}
                </div>
                {post.content && <ExpandableText className="activity-moment-text" lines={5}>{post.content}</ExpandableText>}
                {previewPostImages.length > 0 && <div className={cn('activity-moment-photos', `count-${postPhotoClass}`)}>
                  {previewPostImages.map((image, index) => {
                    const showMore = hasPostMore && index === GALLERY_PREVIEW_LIMIT - 1;
                    return <button type="button" key={image.url} aria-label={showMore ? `查看全部 ${postImages.length} 张照片` : image.alt} onClick={() => openLightbox(postImages, index, `${post.user?.displayName || '同窗'} 的活动回忆`)}>
                      <AuthImage url={thumbnailUrl(image.url)} alt={image.alt} />
                      {showMore && <span className="activity-moment-more"><Camera size={16} /><b>查看全部</b><small>{postImages.length} 张</small></span>}
                    </button>;
                  })}
                </div>}
                {postVideos.length > 0 && <div className="activity-moment-videos">
                  {postVideos.map(video => <AuthVideo key={video.url} url={video.url} />)}
                </div>}
              </div>
            </div>;
          })}
        </div>
      </section>}

      <div className="activity-card-foot">
        {mapUrl
          ? <a className="activity-location" href={mapUrl} target="_blank" rel="noreferrer" aria-label={`查看活动地点：${locationLabel}`}><MapPin size={14} /><span>{locationLabel}</span></a>
          : <span className="activity-location"><MapPin size={14} /><span>{locationLabel}</span></span>}
        <div className="activity-card-actions">
          {activity.canLike !== false && <ActivityLikeButton activity={activity} onLike={likeActivity} />}
          {canViewMemories && <button
            type="button"
            className={cn('activity-plus', hasPostDraft && 'has-draft', (composerOpen || draft.appendPostId) && 'is-open')}
            onClick={() => openMemoryMediaPicker(activity.id)}
            onPointerDown={() => startMemoryLongPress(activity.id)}
            onPointerUp={cancelMemoryLongPress}
            onPointerCancel={cancelMemoryLongPress}
            onPointerLeave={cancelMemoryLongPress}
            onContextMenu={event => { event.preventDefault(); openMemoryTextComposer(activity.id); }}
            aria-label="写回忆：长按写文字，点击上传图片或视频"
            title="长按写文字，点击上传图片或视频"
            aria-expanded={Boolean(composerOpen || draft.appendPostId)}
          ><Plus size={18} /></button>}
          {canViewMemories && <input
            ref={node => { if (node) postFileInputsRef.current[activity.id] = node; else delete postFileInputsRef.current[activity.id]; }}
            type="file"
            className="activity-post-file-input"
            accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,video/x-m4v"
            multiple
            onChange={event => {
              const accepted = selectPostMedia(activity.id, event.target.files);
              event.target.value = '';
              if (accepted) setOpenComposers(current => ({ ...current, [activity.id]: true }));
            }}
          />}
        </div>
      </div>

      {likers.length > 0 && <div className="activity-likers" aria-label={`点赞成员：${likers.map(liker => `${liker.displayName}${liker.count > 1 ? ` ×${liker.count}` : ''}`).join('、')}`}>
        <span className="activity-likers-heart" aria-hidden="true"><Heart3D filled size={13} /></span>
        <span className="activity-likers-list">
          {likers.map(liker => <span className="activity-liker" key={liker.id}>
            <span className="activity-liker-name">{liker.displayName}</span>
            {liker.count > 1 && <span className="activity-liker-count">×{liker.count}</span>}
          </span>)}
        </span>
      </div>}

      {canViewMemories && (composerOpen || draft.appendPostId) && <div className="activity-composer">
        {draft.appendPostId
          ? <div className="activity-resume-note">回忆正文已发布，还有 {draftTotalItems} 项待上传，点击「继续上传」完成即可。</div>
          : <textarea rows="2" autoFocus value={draft.content} onChange={event => updatePostDraft(activity.id, current => ({ ...current, content: event.target.value }))} placeholder="写下这一刻…" maxLength={1000} />}
        {(draft.files.length > 0 || draft.video) && <>
          <div className="activity-draft-photos">
            {visibleDraftFiles.map((item, index) => <div className="activity-draft-photo" key={item.preview}>
              <img src={item.preview} alt={`待补充图片 ${index + 1}`} loading="lazy" />
              <button type="button" onClick={() => removePostFile(activity.id, index)} aria-label="移除图片"><X size={13} /></button>
            </div>)}
            {visibleDraftVideo && <div className="activity-draft-photo activity-draft-video-item">
              <video src={visibleDraftVideo.preview} muted playsInline preload="metadata" />
              <span className="activity-draft-video-play"><Play size={14} fill="currentColor" /></span>
              <button type="button" onClick={() => removePostVideo(activity.id)} aria-label="移除视频"><X size={13} /></button>
            </div>}
          </div>
          {draftTotalItems > EDITOR_PREVIEW_LIMIT && <button
            type="button"
            className="text-button activity-draft-toggle"
            onClick={() => setExpandedPostDrafts(current => ({ ...current, [activity.id]: !current[activity.id] }))}
          >{draftExpanded ? '收起待上传' : `展开全部 ${draftTotalItems} 项（还有 ${hiddenDraftItems} 项）`}</button>}
        </>}
        <div className="activity-composer-foot">
          <div className="activity-composer-actions">
            {!draft.appendPostId && postBusy !== activity.id && <button type="button" className="activity-composer-collapse" onClick={() => setOpenComposers(current => ({ ...current, [activity.id]: false }))}>收起</button>}
            <Button size="sm" icon={Send} loading={postBusy === activity.id} onClick={() => submitPost(activity)}>{draft.appendPostId ? '继续上传' : '发布'}</Button>
          </div>
        </div>
        {postUploadNote?.activityId === activity.id && <div className="activity-upload-status" role="status">{postUploadNote.text}</div>}
      </div>}
    </article>;
  };

  const editorTotalImages = existingImages.length + newFiles.length;
  const editorCollapsed = !editorGalleryExpanded && editorTotalImages > EDITOR_PREVIEW_LIMIT;
  const visibleExistingImages = editorCollapsed ? existingImages.slice(0, EDITOR_PREVIEW_LIMIT) : existingImages;
  const editorRemainingSlots = Math.max(0, EDITOR_PREVIEW_LIMIT - visibleExistingImages.length);
  const visibleNewFiles = editorCollapsed ? newFiles.slice(0, editorRemainingSlots) : newFiles;
  const hiddenEditorImages = editorTotalImages - visibleExistingImages.length - visibleNewFiles.length;
  const canPublish = !isTestUser(me) && data?.canPublish !== false;

  return <div className="page-enter activity-page">
    <div className="page-title-row with-title-icons">
      <div><h1>活动</h1></div>
      {canPublish && <div className="title-icon-actions">
        <IconButton className="title-icon-button" icon={Plus} label="发布活动" onClick={openCreate} />
      </div>}
    </div>
    {loading && !data ? <PageLoading label="正在翻开我们的活动相册…" /> : !data ? <EmptyState icon={FriendsIcon} title="暂时无法加载活动" action={<Button variant="secondary" onClick={() => load()}>重新加载</Button>} /> : <div className="activity-feed">
      {hotTotal > 0 && <section className="activity-hot-zone" aria-label="近期活动">
        {thisWeekList.map(renderActivity)}
        {lastPast && renderActivity(lastPast)}
        {upcomingList.map(renderActivity)}
      </section>}
      {historyTotal > 0 && <section className="activity-archive" aria-label="更多活动回忆">
        <h2 className="activity-archive-title">更多活动回忆</h2>
        <div className="activity-type-list">
          {historyGroups.map(group => {
            const expanded = expandedHistoryType === group.type;
            return <section className={cn('activity-type-group', expanded && 'is-open')} key={group.type}>
              <button
                type="button"
                className="activity-type-trigger"
                aria-expanded={expanded}
                onClick={() => setExpandedHistoryType(current => current === group.type ? '' : group.type)}
              >
                <span className="activity-type-copy">
                  <b>{group.type}</b>
                  <small>{group.items.length} 场</small>
                </span>
                <span className="activity-type-toggle" aria-hidden="true"><ChevronDown size={16} /></span>
              </button>
              {expanded && <div className="activity-type-body">{group.items.map(renderActivity)}</div>}
            </section>;
          })}
        </div>
      </section>}
      {hotTotal === 0 && historyTotal === 0 && <EmptyState icon={FriendsIcon} title="还没有活动" action={canPublish ? <Button icon={Plus} onClick={openCreate}>发布活动</Button> : null} />}
    </div>}

    {editor && <Modal
      className="act-compose-modal"
      title={editor.mode === 'edit' ? '编辑活动' : '发布活动'}
      width="660px"
      onClose={closeEditor}
      footer={<><Button variant="ghost" onClick={closeEditor}>取消</Button><Button type="submit" form="activity-editor-form" loading={saving} icon={Sparkles}>{editor.mode === 'edit' ? '保存' : '发布'}</Button></>}
    >
      <form id="activity-editor-form" className="act-compose" onSubmit={saveActivity}>
        <div className={cn('act-compose-cover', (posterPreview || (!removePoster && editor.activity?.posterUrl)) && 'has-image')}>
          <label className="act-compose-cover-pick">
            <input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { choosePoster(event.target.files?.[0] || null); event.target.value = ''; }} aria-label={posterPreview || (!removePoster && editor.activity?.posterUrl) ? '更换封面' : '添加封面'} />
            {posterPreview
              ? <img src={posterPreview} alt="活动封面预览" />
              : (!removePoster && editor.activity?.posterUrl
                ? <AuthImage url={posterThumbnailUrl(editor.activity.posterUrl)} alt="当前活动封面" />
                : <span className="act-compose-cover-empty"><ImagePlus size={24} /><small>添加封面</small></span>)}
            <span className="act-compose-cover-badge" aria-hidden="true"><Camera size={15} /></span>
          </label>
          {(posterPreview || (!removePoster && editor.activity?.posterUrl)) && <button
            type="button"
            className="act-compose-cover-remove"
            onClick={() => posterFile ? choosePoster(null) : setRemovePoster(true)}
            aria-label={posterFile ? '取消选择封面' : '移除活动封面'}
          ><X size={15} /></button>}
          {editor.mode === 'edit' && editor.activity?.posterUrl && removePoster && !posterFile && <button type="button" className="act-compose-cover-undo" onClick={() => setRemovePoster(false)}>恢复原封面</button>}
        </div>

        <div className="act-compose-types" role="group" aria-label="活动类型">
          {activityTypeOptions.map(type => <button
            type="button"
            key={type}
            className={cn('act-compose-type', form.type === type && 'is-active')}
            onClick={() => setForm(current => ({ ...current, type }))}
          >{type}</button>)}
          <button
            type="button"
            className={cn('act-compose-type', form.type === OTHER_ACTIVITY_TYPE_VALUE && 'is-active')}
            onClick={() => setForm(current => ({ ...current, type: OTHER_ACTIVITY_TYPE_VALUE }))}
          >+ 自定义</button>
        </div>
        {form.type === OTHER_ACTIVITY_TYPE_VALUE && <input
          className="act-compose-custom-type"
          value={form.customType}
          onChange={event => setForm({ ...form, customType: event.target.value })}
          placeholder="输入活动类型"
          maxLength={20}
          autoFocus
          aria-label="自定义活动类型"
        />}

        <input
          className="act-compose-title"
          value={form.title}
          onChange={event => setForm({ ...form, title: event.target.value })}
          placeholder="活动主题"
          maxLength={80}
          aria-label="活动主题"
          required
        />

        <div className="act-compose-meta">
          <div className="act-compose-when">
            <CalendarDays size={18} />
            <input type="date" value={form.startsDate} onChange={event => setForm({ ...form, startsDate: event.target.value })} aria-label="活动日期" required />
            <Clock3 size={18} />
            <input type="time" value={form.startsTime} onChange={event => setForm({ ...form, startsTime: event.target.value })} aria-label="活动时间" />
          </div>
          <div className="act-compose-where">
            <MapPin size={18} />
            <input value={form.location} onChange={event => updateLocation(event.target.value)} placeholder="地点 / 地址" maxLength={120} aria-label="活动地点或地址" required />
            {geo && <button type="button" className="act-compose-geo-chip" onClick={clearGeo} title="清除地图位置" aria-label="清除地图位置">已定位<X size={12} /></button>}
            <button
              type="button"
              className={cn('act-compose-locate', locating && 'is-busy')}
              onClick={locateCurrentPosition}
              disabled={locating}
              title="使用当前位置"
              aria-label="使用当前位置"
            >{locating ? <LoaderCircle size={17} className="spin" /> : <LocateFixed size={17} />}</button>
          </div>
        </div>

        <textarea
          className="act-compose-desc"
          rows="3"
          value={form.description}
          onChange={event => setForm({ ...form, description: event.target.value })}
          placeholder="安排与想说的话…"
          maxLength={2000}
          aria-label="活动介绍"
          required
        />

        <div className="act-compose-gallery-head">
          <span><Camera size={16} />照片</span>
          <small>{Math.max(0, MAX_ACTIVITY_IMAGES - existingImages.filter(image => !image.removed).length - newFiles.length)} 张可添加</small>
        </div>
        <div className="act-compose-gallery">
          {visibleExistingImages.map(image => <div className={cn('act-compose-thumb', image.removed && 'is-removed')} key={`existing-${image.index}`}>
            <AuthImage url={thumbnailUrl(image.url)} alt={`活动照片 ${image.index + 1}`} />
            <button type="button" onClick={() => toggleExistingImage(image.index)} aria-label={image.removed ? '恢复照片' : '移除照片'}>
              {image.removed ? <RotateCcw size={13} /> : <X size={13} />}
            </button>
            {image.removed && <span>已移除</span>}
          </div>)}
          {visibleNewFiles.map((item, index) => <div className="act-compose-thumb" key={item.preview}>
            <img src={item.preview} alt={`待上传活动照片 ${index + 1}`} loading="lazy" />
            <button type="button" onClick={() => removeNewFile(index)} aria-label="移除图片"><X size={13} /></button>
          </div>)}
          {Math.max(0, MAX_ACTIVITY_IMAGES - existingImages.filter(image => !image.removed).length - newFiles.length) > 0 && <label className="act-compose-add">
            <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => { chooseAttachments(event.target.files); event.target.value = ''; }} aria-label="添加活动照片" />
            <Plus size={20} />
            <small>添加</small>
          </label>}
        </div>
        {editorTotalImages > EDITOR_PREVIEW_LIMIT && <button
          type="button"
          className="act-compose-more"
          onClick={() => setEditorGalleryExpanded(value => !value)}
        >{editorGalleryExpanded ? '收起照片' : `展开全部 ${editorTotalImages} 张（还有 ${hiddenEditorImages} 张）`}</button>}
        {uploadStatus && <div className="act-compose-status" role="status"><LoaderCircle size={14} className="spin" />{uploadStatus}</div>}
      </form>
    </Modal>}

    <Lightbox data={lightbox} onClose={() => setLightbox(null)} onStep={stepLightbox} />
  </div>;
}
