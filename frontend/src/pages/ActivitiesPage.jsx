import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Camera, ChevronLeft, ChevronRight, Clock3, ImagePlus, MapPin, Pencil, Play, Plus, Send, Sparkles, Trash2, X } from 'lucide-react';
import { api, getToken } from '../api.js';
import { cn, date } from '../utils.js';
import { Avatar, Button, EmptyState, Field, FriendsIcon, IconButton, Modal, PageLoading } from '../components/UI.jsx';

const pad = value => String(value).padStart(2, '0');
const weekdays = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];

const formatActivityTime = value => {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '';
  const shifted = new Date(parsed.getTime() + 8 * 3600000);
  return `${shifted.getUTCMonth() + 1}月${shifted.getUTCDate()}日 ${weekdays[shifted.getUTCDay()]} ${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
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
const emptyForm = () => ({ title: '', type: DEFAULT_ACTIVITY_TYPE, customType: '', description: '', startsDate: '', startsTime: defaultActivityTime, location: '' });
const emptyPostDraft = () => ({ content: '', files: [], video: null });
const POST_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const POST_VIDEO_TYPES = ['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v'];
const MAX_POST_VIDEO_BYTES = 50 * 1024 * 1024;

function AuthImage({ url, alt, className, onClick }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    if (!url) { setSrc(''); return undefined; }
    let active = true;
    setSrc('');
    fetch(url, { headers: { Authorization: `Bearer ${getToken()}` } })
      .then(response => response.ok ? response.blob() : Promise.reject(new Error('图片加载失败')))
      .then(blob => { if (active) setSrc(URL.createObjectURL(blob)); })
      .catch(() => { if (active) setSrc(''); });
    return () => { active = false; };
  }, [url]);
  useEffect(() => () => { if (src.startsWith('blob:')) URL.revokeObjectURL(src); }, [src]);
  if (!src) return <span className={cn(className, 'activity-image-loading')} aria-hidden="true" />;
  return <img className={className} src={src} alt={alt} onClick={onClick} />;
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
      <AuthImage url={current.url} alt={current.alt || '活动照片'} className="activity-lightbox-image" />
      <div className="activity-lightbox-caption">{current.alt || '活动回忆'}{data.images.length > 1 ? ` · ${data.index + 1}/${data.images.length}` : ''}</div>
    </div>
    {data.images.length > 1 && <button type="button" className="activity-lightbox-nav next" onClick={event => { event.stopPropagation(); onStep(1); }} aria-label="下一张"><ChevronRight size={26} /></button>}
  </div>, document.body);
}

export default function ActivitiesPage({ bootstrap, notify }) {
  const me = bootstrap.user;
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState('week');
  const [editor, setEditor] = useState(null);
  const [form, setForm] = useState(emptyForm());
  const [posterFile, setPosterFile] = useState(null);
  const [posterPreview, setPosterPreview] = useState('');
  const [removePoster, setRemovePoster] = useState(false);
  const [existingImages, setExistingImages] = useState([]);
  const [newFiles, setNewFiles] = useState([]);
  const [saving, setSaving] = useState(false);
  const [postDrafts, setPostDrafts] = useState({});
  const [postBusy, setPostBusy] = useState('');
  const [lightbox, setLightbox] = useState(null);
  const draftPreviewsRef = useRef({ posterPreview: '', newFiles: [], postDrafts: {} });

  useEffect(() => {
    draftPreviewsRef.current = { posterPreview, newFiles, postDrafts };
  });
  useEffect(() => () => {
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

  const weekList = useMemo(() => [...(data?.thisWeek || []), ...(data?.upcoming || [])], [data]);
  const pastList = data?.past || [];
  const activityTypeOptions = useMemo(() => {
    const custom = (data?.types || []).filter(type => typeof type === 'string' && type && type !== '其他类型' && !ACTIVITY_TYPE_OPTIONS.includes(type));
    return [...ACTIVITY_TYPE_OPTIONS, ...Array.from(new Set(custom))];
  }, [data]);

  const clearEditorDrafts = () => {
    if (posterPreview.startsWith('blob:')) URL.revokeObjectURL(posterPreview);
    newFiles.forEach(item => URL.revokeObjectURL(item.preview));
    setPosterFile(null); setPosterPreview(''); setRemovePoster(false); setNewFiles([]); setExistingImages([]);
  };
  const closeEditor = () => { if (saving) return; clearEditorDrafts(); setEditor(null); };
  const openCreate = () => {
    clearEditorDrafts();
    setForm(emptyForm());
    setEditor({ mode: 'create', activity: null });
  };
  const openEdit = activity => {
    clearEditorDrafts();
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
    const remaining = Math.max(0, 9 - keptExisting - newFiles.length);
    const accepted = files.slice(0, remaining);
    if (accepted.length < files.length) notify('活动照片附件最多 9 张，已保留前面的图片', 'error');
    if (!accepted.length) return;
    setNewFiles(current => [...current, ...accepted.map(file => ({ file, preview: URL.createObjectURL(file) }))]);
  };

  const saveActivity = async event => {
    event.preventDefault();
    if (!editor || saving) return;
    const { title, type, customType, description, location, startsDate, startsTime } = form;
    const activityType = type === OTHER_ACTIVITY_TYPE_VALUE ? customType.trim() : type;
    const locationText = location.trim();
    if (!title.trim() || !activityType || !description.trim() || !locationText || !startsDate) { notify('请填写活动主题、活动类型、日期、地点/地址和活动介绍', 'error'); return; }
    const iso = toIsoFromInput(`${startsDate}T${startsTime || defaultActivityTime}`);
    if (!iso) { notify('活动时间格式不正确', 'error'); return; }
    if (existingImages.filter(image => !image.removed).length + newFiles.length > 9) { notify('活动照片附件最多 9 张', 'error'); return; }
    setSaving(true);
    try {
      const body = new FormData();
      body.append('title', title.trim());
      body.append('type', activityType);
      body.append('description', description.trim());
      body.append('startsAt', iso);
      body.append('locationName', locationText);
      body.append('address', '');
      if (editor.mode === 'edit' && (editor.activity.latitude != null || editor.activity.longitude != null)) {
        const keepCoords = locationText === locationTextOf(editor.activity) && editor.activity.latitude != null && editor.activity.longitude != null;
        body.append('latitude', keepCoords ? String(editor.activity.latitude) : '');
        body.append('longitude', keepCoords ? String(editor.activity.longitude) : '');
      }
      if (posterFile) body.append('poster', posterFile, posterFile.name || 'poster.jpg');
      if (removePoster) body.append('removePoster', 'true');
      newFiles.forEach(item => body.append('attachments', item.file, item.file.name || 'activity.jpg'));
      let saved;
      if (editor.mode === 'edit') {
        saved = await api(`/api/activities/${editor.activity.id}`, { method: 'PUT', body });
        const removedIndexes = existingImages.filter(image => image.removed).map(image => image.index).sort((a, b) => b - a);
        for (const index of removedIndexes) {
          try { await api(`/api/activities/${editor.activity.id}/images/${index}`, { method: 'DELETE' }); }
          catch (err) { notify(`部分图片移除失败：${err.message}`, 'error'); }
        }
      } else {
        saved = await api('/api/activities', { method: 'POST', body });
      }
      clearEditorDrafts();
      setEditor(null);
      notify(editor.mode === 'edit' ? `活动「${saved.title}」已更新` : `活动「${saved.title}」已发布`);
      await load(true);
    } catch (err) { notify(err.message, 'error'); }
    finally { setSaving(false); }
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
    if (!files.length) return;
    const draft = postDrafts[activityId] || emptyPostDraft();
    const imageFiles = [];
    let unsupportedFile = false;
    files.forEach(file => {
      if (POST_IMAGE_TYPES.includes(file.type)) imageFiles.push(file);
      else if (!POST_VIDEO_TYPES.includes(file.type)) unsupportedFile = true;
    });
    const acceptedImages = imageFiles.slice(0, Math.max(0, 9 - draft.files.length));
    const videoFiles = files.filter(file => POST_VIDEO_TYPES.includes(file.type));
    const oversizedVideo = videoFiles.some(file => file.size > MAX_POST_VIDEO_BYTES);
    const usableVideos = videoFiles.filter(file => file.size <= MAX_POST_VIDEO_BYTES);
    const videoFile = usableVideos[0] || null;
    if (acceptedImages.length < imageFiles.length) notify('每次最多添加 9 张图片', 'error');
    if (oversizedVideo) notify('单个视频不能超过 50 MB', 'error');
    if (usableVideos.length > 1) notify('每条回忆最多添加 1 个视频', 'error');
    if (unsupportedFile) notify('仅支持 JPG、PNG、WebP 图片或 MP4、WebM、MOV 视频', 'error');
    if (!acceptedImages.length && !videoFile) return;
    const imageItems = acceptedImages.map(file => ({ file, preview: URL.createObjectURL(file) }));
    const videoItem = videoFile ? { file: videoFile, preview: URL.createObjectURL(videoFile) } : null;
    updatePostDraft(activityId, current => {
      if (videoItem && current.video?.preview) URL.revokeObjectURL(current.video.preview);
      return { ...current, files: [...current.files, ...imageItems], video: videoItem || current.video };
    });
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
    const draft = postDrafts[activity.id] || emptyPostDraft();
    const content = draft.content.trim();
    const video = draft.video;
    if (!content && !draft.files.length && !video) { notify('请填写回忆内容或至少选择图片、视频', 'error'); return; }
    if (postBusy) return;
    setPostBusy(activity.id);
    try {
      const body = new FormData();
      body.append('content', content);
      draft.files.forEach(item => body.append('images', item.file, item.file.name || 'activity-photo.jpg'));
      if (video) body.append('videos', video.file, video.file.name || 'activity-video.mp4');
      await api(`/api/activities/${activity.id}/posts`, { method: 'POST', body });
      draft.files.forEach(item => URL.revokeObjectURL(item.preview));
      if (video?.preview) URL.revokeObjectURL(video.preview);
      setPostDrafts(current => ({ ...current, [activity.id]: emptyPostDraft() }));
      notify('回忆记录已补充');
      await load(true);
    } catch (err) { notify(err.message, 'error'); }
    finally { setPostBusy(''); }
  };
  const removePost = async (activity, post) => {
    if (!window.confirm('确定删除这条回忆记录吗？')) return;
    try {
      await api(`/api/activities/${activity.id}/posts/${post.id}`, { method: 'DELETE' });
      notify('回忆记录已删除');
      await load(true);
    } catch (err) { notify(err.message, 'error'); }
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
    const gallery = [
      ...(activity.posterUrl ? [{ url: activity.posterUrl, alt: `${activity.title} 活动海报` }] : []),
      ...activity.images.map((image, index) => ({ url: image.url, alt: `${activity.title} 活动照片 ${index + 1}` }))
    ];
    const posterOffset = activity.posterUrl ? 1 : 0;
    const draft = postDrafts[activity.id] || emptyPostDraft();
    const canViewMemories = activity.canViewMemories !== false;
    return <article className="activity-card" key={activity.id}>
      <div className="activity-card-head">
        <div className="activity-card-title">
          <div className="activity-title-row">
            <h2>{activity.title}</h2>
            <span className="activity-type-tag">{activity.type || DEFAULT_ACTIVITY_TYPE}</span>
          </div>
          <div className="activity-meta">
            <span><Clock3 size={14} />{formatActivityTime(activity.startsAt)}</span>
            <span><MapPin size={14} />{activity.locationName}{activity.address ? ` · ${activity.address}` : ''}</span>
            {mapUrl && <a className="activity-map-link" href={mapUrl} target="_blank" rel="noreferrer">地图查看</a>}
          </div>
        </div>
        {activity.canManage && <div className="activity-card-tools">
          <IconButton icon={Pencil} label={`编辑活动「${activity.title}」`} onClick={() => openEdit(activity)} />
          <IconButton icon={Trash2} label={`删除活动「${activity.title}」`} onClick={() => removeActivity(activity)} />
        </div>}
      </div>

      {activity.posterUrl
        ? <button type="button" className="activity-poster" onClick={() => openLightbox(gallery, 0, `活动「${activity.title}」`)}>
          <AuthImage url={activity.posterUrl} alt={`${activity.title} 活动海报`} />
        </button>
        : <div className="activity-poster-placeholder">
          <FriendsIcon size={34} />
          <span>{formatActivityTime(activity.startsAt)} · {activity.locationName}</span>
        </div>}

      <p className="activity-description">{activity.description}</p>

      {activity.images.length > 0 && <div className={cn('activity-gallery', `cols-${Math.min(3, activity.images.length)}`)}>
        {activity.images.map((image, index) => <button type="button" className={cn('activity-gallery-item', activity.images.length === 1 && 'cols-1')} key={image.index} onClick={() => openLightbox(gallery, posterOffset + index, `活动「${activity.title}」`)}>
          <AuthImage url={image.url} alt={`${activity.title} 活动照片 ${index + 1}`} />
        </button>)}
      </div>}

      {canViewMemories && <section className="activity-moments">
        <h3 className="activity-section-title">回忆</h3>
        <div className="activity-composer">
          <textarea rows="2" value={draft.content} onChange={event => updatePostDraft(activity.id, current => ({ ...current, content: event.target.value }))} placeholder="写下这一刻…" maxLength={1000} />
          {(draft.files.length > 0 || draft.video) && <div className="activity-draft-photos">
            {draft.files.map((item, index) => <div className="activity-draft-photo" key={item.preview}>
              <img src={item.preview} alt={`待补充图片 ${index + 1}`} />
              <button type="button" onClick={() => removePostFile(activity.id, index)} aria-label="移除图片"><X size={13} /></button>
            </div>)}
            {draft.video && <div className="activity-draft-photo activity-draft-video-item">
              <video src={draft.video.preview} muted playsInline preload="metadata" />
              <span className="activity-draft-video-play"><Play size={14} fill="currentColor" /></span>
              <button type="button" onClick={() => removePostVideo(activity.id)} aria-label="移除视频"><X size={13} /></button>
            </div>}
          </div>}
          <div className="activity-composer-foot">
            {(draft.files.length < 9 || !draft.video) && <label className="activity-media-add" title="添加图片或视频" aria-label="添加图片或视频">
              <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4,video/webm,video/quicktime,video/x-m4v" multiple onChange={event => { selectPostMedia(activity.id, event.target.files); event.target.value = ''; }} />
              <Plus size={19} />
            </label>}
            <Button size="sm" icon={Send} loading={postBusy === activity.id} onClick={() => submitPost(activity)}>发布</Button>
          </div>
        </div>
        {activity.posts.length > 0 && <div className="activity-moment-list">
          {activity.posts.map(post => {
            const postImages = post.images.map((image, index) => ({ url: image.url, alt: `${post.user?.displayName || '同窗'} 补充的活动图片 ${index + 1}` }));
            const postVideos = post.videos || [];
            return <div className="activity-moment" key={post.id}>
              <Avatar user={post.user} size="md" />
              <div className="activity-moment-body">
                <div className="activity-moment-head">
                  <div><b>{post.user?.displayName || '同窗'}</b><small>{date(post.createdAt, true)}</small></div>
                  {post.canDelete && <button type="button" className="text-button muted" onClick={() => removePost(activity, post)}>删除</button>}
                </div>
                {post.content && <p className="activity-moment-text">{post.content}</p>}
                {postImages.length > 0 && <div className={cn('activity-moment-photos', `count-${postImages.length}`)}>
                  {postImages.map((image, index) => <button type="button" key={image.url} onClick={() => openLightbox(postImages, index, `${post.user?.displayName || '同窗'} 的活动回忆`)}>
                    <AuthImage url={image.url} alt={image.alt} />
                  </button>)}
                </div>}
                {postVideos.length > 0 && <div className="activity-moment-videos">
                  {postVideos.map(video => <AuthVideo key={video.url} url={video.url} />)}
                </div>}
              </div>
            </div>;
          })}
        </div>}
      </section>}
    </article>;
  };

  return <div className="page-enter activity-page">
    <div className="page-title-row">
      <div>
        <h1>活动</h1>
        <p>{me.role === 'ADMIN' ? '发布线下活动，收集大家的文字、照片和视频回忆，把共同的经历好好留存。' : '一起走过的路、看过的风景，都在这里慢慢攒成我们的回忆。'}</p>
      </div>
      {me.role === 'ADMIN' && <Button icon={Plus} onClick={openCreate}>发布活动</Button>}
    </div>
    <div className="reading-toolbar card">
      <div className="segmented">
        <button type="button" className={tab === 'week' ? 'active' : ''} onClick={() => setTab('week')}>本周活动 <b>{weekList.length}</b></button>
        <button type="button" className={tab === 'past' ? 'active' : ''} onClick={() => setTab('past')}>往期回忆 <b>{pastList.length}</b></button>
      </div>
    </div>
    {loading && !data ? <PageLoading label="正在翻开我们的活动相册…" /> : !data ? <EmptyState icon={FriendsIcon} title="暂时无法加载活动" description="网络恢复后可以重新加载。" action={<Button variant="secondary" onClick={() => load()}>重新加载</Button>} /> : <div className="activity-feed">
      {tab === 'week' && <>
        {(data.thisWeek || []).map(renderActivity)}
        {(data.upcoming || []).length > 0 && <>
          <div className="activity-subhead"><span>即将开始</span><small>提前留出时间，一起出发</small></div>
          {data.upcoming.map(renderActivity)}
        </>}
        {weekList.length === 0 && <EmptyState icon={FriendsIcon} title="本周还没有活动安排" description={me.role === 'ADMIN' ? '点击右上角「发布活动」，把下一次相聚写进大家的期待里。' : '等管理员发布活动后，这里会出现本周的相聚安排；往期回忆也可以先翻一翻。'} action={me.role === 'ADMIN' ? <Button icon={Plus} onClick={openCreate}>发布活动</Button> : null} />}
      </>}
      {tab === 'past' && (pastList.length > 0 ? pastList.map(renderActivity) : <EmptyState icon={Camera} title="还没有往期回忆" description="每一次活动结束后，文字、照片和视频都会慢慢攒成我们的回忆册。" />)}
    </div>}

    {editor && <Modal
      title={editor.mode === 'edit' ? '编辑活动' : '发布活动'}
      description="选择活动类型，写下活动的时间、地点和介绍，上传海报和现场照片，邀请大家一起留下回忆。"
      width="760px"
      onClose={closeEditor}
      footer={<><Button variant="ghost" onClick={closeEditor}>取消</Button><Button type="submit" form="activity-editor-form" loading={saving} icon={Sparkles}>{editor.mode === 'edit' ? '保存修改' : '发布活动'}</Button></>}
    >
      <form id="activity-editor-form" className="form-grid" onSubmit={saveActivity}>
        <Field label="活动主题" required><input value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} placeholder="例如：周末塘朗山徒步" maxLength={80} required /></Field>
        <Field label="活动类型" required>
          <select value={form.type} onChange={event => setForm({ ...form, type: event.target.value })} required>
            {activityTypeOptions.map(type => <option key={type} value={type}>{type}</option>)}
            <option value={OTHER_ACTIVITY_TYPE_VALUE}>其他类型</option>
          </select>
          {form.type === OTHER_ACTIVITY_TYPE_VALUE && <input value={form.customType} onChange={event => setForm({ ...form, customType: event.target.value })} placeholder="填写新的活动类型" maxLength={20} required />}
        </Field>
        <div className="grid-2">
          <div className="field">
            <span className="field-label">活动时间<b>*</b><small>时间默认 {defaultActivityTime}</small></span>
            <div className="activity-time-inputs">
              <input type="date" aria-label="活动日期" value={form.startsDate} onChange={event => setForm({ ...form, startsDate: event.target.value })} required />
              <input type="time" aria-label="活动时间" value={form.startsTime} onChange={event => setForm({ ...form, startsTime: event.target.value })} />
            </div>
          </div>
          <Field label="活动地点 / 地址" required hint="定位或详细地址"><input value={form.location} onChange={event => setForm({ ...form, location: event.target.value })} placeholder="例如：塘朗山郊野公园 或 深圳市南山区龙珠大道" maxLength={120} required /></Field>
        </div>
        <Field label="活动介绍" required hint="讲讲这次活动的安排和想说的话"><textarea rows="4" value={form.description} onChange={event => setForm({ ...form, description: event.target.value })} placeholder="例如：一起爬山、看城市天际线，记得穿运动鞋，带一瓶水。" maxLength={2000} required /></Field>
        <div className="field">
          <span className="field-label">活动海报<small>选填 · 1 张，JPG / PNG / WebP，不超过 10MB</small></span>
          <div className="activity-poster-editor">
            <div className="activity-poster-preview">
              {posterPreview ? <img src={posterPreview} alt="活动海报预览" /> : (editor.activity?.posterUrl && !removePoster ? <AuthImage url={editor.activity.posterUrl} alt="当前活动海报" /> : <span className="activity-poster-empty"><ImagePlus size={22} /></span>)}
            </div>
            <div className="activity-poster-actions">
              <label className="plan-file-input"><input type="file" accept="image/jpeg,image/png,image/webp" onChange={event => { choosePoster(event.target.files?.[0] || null); event.target.value = ''; }} /><span>{posterFile ? posterFile.name : '选择海报图片'}</span></label>
              {posterFile && <button type="button" className="text-button muted" onClick={() => choosePoster(null)}>取消选择</button>}
              {editor.mode === 'edit' && editor.activity?.posterUrl && !posterFile && <button type="button" className="text-button muted" onClick={() => setRemovePoster(current => !current)}>{removePoster ? '恢复原海报' : '移除海报'}</button>}
            </div>
          </div>
        </div>
        <div className="field">
          <span className="field-label">活动照片附件<small>选填 · 最多 9 张，JPG / PNG / WebP，单张不超过 10MB</small></span>
          {(existingImages.length > 0 || newFiles.length > 0) && <div className="activity-editor-gallery">
            {existingImages.map(image => <div className={cn('activity-editor-photo', image.removed && 'removed')} key={image.index}>
              <AuthImage url={image.url} alt={`活动附件 ${image.index + 1}`} />
              <button type="button" onClick={() => toggleExistingImage(image.index)} aria-label={image.removed ? '恢复图片' : '移除图片'}><X size={13} /></button>
              {image.removed && <span className="activity-photo-removed-tag">保存后移除</span>}
            </div>)}
            {newFiles.map((item, index) => <div className="activity-editor-photo" key={item.preview}>
              <img src={item.preview} alt={`待上传活动照片 ${index + 1}`} />
              <button type="button" onClick={() => removeNewFile(index)} aria-label="移除图片"><X size={13} /></button>
            </div>)}
          </div>}
          <label className="plan-file-input"><input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => { chooseAttachments(event.target.files); event.target.value = ''; }} /><span><Camera size={15} />添加活动照片（还可添加 {Math.max(0, 9 - existingImages.filter(image => !image.removed).length - newFiles.length)} 张）</span></label>
        </div>
      </form>
    </Modal>}

    <Lightbox data={lightbox} onClose={() => setLightbox(null)} onStep={stepLightbox} />
  </div>;
}
