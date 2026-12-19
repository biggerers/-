import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarHeart, Camera, ChevronLeft, ChevronRight, Clock3, ImagePlus, MapPin, MessageCircle, Pencil, Plus, RefreshCw, Send, Sparkles, Trash2, X } from 'lucide-react';
import { api, getToken } from '../api.js';
import { cn, date } from '../utils.js';
import { Avatar, Badge, Button, EmptyState, Field, IconButton, Modal, PageLoading } from '../components/UI.jsx';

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

const emptyForm = () => ({ title: '', description: '', startsAt: '', locationName: '', address: '', latitude: '', longitude: '' });
const emptyPostDraft = () => ({ content: '', files: [] });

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
  const [commentDrafts, setCommentDrafts] = useState({});
  const [commentBusy, setCommentBusy] = useState('');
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
    Object.values(current.postDrafts || {}).forEach(draft => (draft.files || []).forEach(item => URL.revokeObjectURL(item.preview)));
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
  const bucketOf = activity => {
    if ((data?.thisWeek || []).some(item => item.id === activity.id)) return { label: '本周活动', tone: 'success' };
    if ((data?.upcoming || []).some(item => item.id === activity.id)) return { label: '即将开始', tone: 'warning' };
    return { label: '往期回忆', tone: 'muted' };
  };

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
    setForm({
      title: activity.title || '',
      description: activity.description || '',
      startsAt: toShanghaiDateTimeInput(activity.startsAt),
      locationName: activity.locationName || '',
      address: activity.address || '',
      latitude: activity.latitude == null ? '' : String(activity.latitude),
      longitude: activity.longitude == null ? '' : String(activity.longitude)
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
    const { title, description, locationName, address, latitude, longitude, startsAt } = form;
    if (!title.trim() || !description.trim() || !locationName.trim() || !startsAt) { notify('请填写活动主题、时间、地点和活动介绍', 'error'); return; }
    const latRaw = String(latitude).trim();
    const lngRaw = String(longitude).trim();
    if ((latRaw && !lngRaw) || (!latRaw && lngRaw)) { notify('纬度和经度需要同时填写，或都留空', 'error'); return; }
    if (latRaw && (!Number.isFinite(Number(latRaw)) || Math.abs(Number(latRaw)) > 90)) { notify('纬度需为 -90 到 90 之间的数字', 'error'); return; }
    if (lngRaw && (!Number.isFinite(Number(lngRaw)) || Math.abs(Number(lngRaw)) > 180)) { notify('经度需为 -180 到 180 之间的数字', 'error'); return; }
    const iso = toIsoFromInput(startsAt);
    if (!iso) { notify('活动时间格式不正确', 'error'); return; }
    if (existingImages.filter(image => !image.removed).length + newFiles.length > 9) { notify('活动照片附件最多 9 张', 'error'); return; }
    setSaving(true);
    try {
      const body = new FormData();
      body.append('title', title.trim());
      body.append('description', description.trim());
      body.append('startsAt', iso);
      body.append('locationName', locationName.trim());
      body.append('address', address.trim());
      body.append('latitude', latRaw);
      body.append('longitude', lngRaw);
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
    if (!window.confirm(`确定删除活动「${activity.title}」吗？现场照片和留言也会一并移除。`)) return;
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
  const selectPostFiles = (activityId, fileList) => {
    const files = Array.from(fileList || []);
    if (!files.length) return;
    const draft = postDrafts[activityId] || emptyPostDraft();
    const accepted = files.slice(0, Math.max(0, 9 - draft.files.length));
    if (accepted.length < files.length) notify('每个照片分享最多 9 张照片', 'error');
    if (!accepted.length) return;
    updatePostDraft(activityId, current => ({ ...current, files: [...current.files, ...accepted.map(file => ({ file, preview: URL.createObjectURL(file) }))] }));
  };
  const removePostFile = (activityId, index) => updatePostDraft(activityId, current => {
    const target = current.files[index];
    if (target) URL.revokeObjectURL(target.preview);
    return { ...current, files: current.files.filter((_, i) => i !== index) };
  });
  const submitPost = async activity => {
    const draft = postDrafts[activity.id] || emptyPostDraft();
    if (!draft.files.length) { notify('请至少选择一张活动照片再分享', 'error'); return; }
    if (postBusy) return;
    setPostBusy(activity.id);
    try {
      const body = new FormData();
      body.append('content', draft.content.trim());
      draft.files.forEach(item => body.append('images', item.file, item.file.name || 'activity-photo.jpg'));
      await api(`/api/activities/${activity.id}/posts`, { method: 'POST', body });
      draft.files.forEach(item => URL.revokeObjectURL(item.preview));
      setPostDrafts(current => ({ ...current, [activity.id]: emptyPostDraft() }));
      notify('照片已分享，这份回忆又多了一页');
      await load(true);
    } catch (err) { notify(err.message, 'error'); }
    finally { setPostBusy(''); }
  };
  const removePost = async (activity, post) => {
    if (!window.confirm('确定删除这条照片分享吗？')) return;
    try {
      await api(`/api/activities/${activity.id}/posts/${post.id}`, { method: 'DELETE' });
      notify('照片分享已删除');
      await load(true);
    } catch (err) { notify(err.message, 'error'); }
  };
  const submitComment = async activity => {
    const content = (commentDrafts[activity.id] || '').trim();
    if (!content) { notify('请先写下留言内容', 'error'); return; }
    if (commentBusy) return;
    setCommentBusy(activity.id);
    try {
      await api(`/api/activities/${activity.id}/comments`, { method: 'POST', body: { content } });
      setCommentDrafts(current => ({ ...current, [activity.id]: '' }));
      notify('留言已送达');
      await load(true);
    } catch (err) { notify(err.message, 'error'); }
    finally { setCommentBusy(''); }
  };
  const removeComment = async (activity, comment) => {
    if (!window.confirm('确定删除这条留言吗？')) return;
    try {
      await api(`/api/activities/${activity.id}/comments/${comment.id}`, { method: 'DELETE' });
      notify('留言已删除');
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
    const badge = bucketOf(activity);
    const mapUrl = mapUrlOf(activity);
    const gallery = [
      ...(activity.posterUrl ? [{ url: activity.posterUrl, alt: `${activity.title} 活动海报` }] : []),
      ...activity.images.map((image, index) => ({ url: image.url, alt: `${activity.title} 活动照片 ${index + 1}` }))
    ];
    const posterOffset = activity.posterUrl ? 1 : 0;
    const draft = postDrafts[activity.id] || emptyPostDraft();
    const commentValue = commentDrafts[activity.id] || '';
    return <article className="activity-card" key={activity.id}>
      <div className="activity-card-head">
        <div className="activity-card-title">
          <div className="activity-badges"><Badge tone={badge.tone}>{badge.label}</Badge><Badge tone="soft">{activity.postCount} 条照片分享</Badge><Badge tone="muted">{activity.commentCount} 条留言</Badge></div>
          <h2>{activity.title}</h2>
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
          <span className="activity-poster-tag"><Sparkles size={13} />活动海报</span>
        </button>
        : <div className="activity-poster-placeholder">
          <CalendarHeart size={34} />
          <span>{formatActivityTime(activity.startsAt)} · {activity.locationName}</span>
        </div>}

      <p className="activity-description">{activity.description}</p>

      {activity.images.length > 0 && <div className={cn('activity-gallery', `cols-${Math.min(3, activity.images.length)}`)}>
        {activity.images.map((image, index) => <button type="button" className={cn('activity-gallery-item', activity.images.length === 1 && 'cols-1')} key={image.index} onClick={() => openLightbox(gallery, posterOffset + index, `活动「${activity.title}」`)}>
          <AuthImage url={image.url} alt={`${activity.title} 活动照片 ${index + 1}`} />
        </button>)}
      </div>}

      <section className="activity-moments">
        <div className="activity-section-head">
          <div><h3>现场回忆</h3><p>把今天的笑声和风景留在这里</p></div>
          <Badge tone="soft">{activity.posts.length} 条分享</Badge>
        </div>
        <div className="activity-composer">
          <textarea rows="2" value={draft.content} onChange={event => updatePostDraft(activity.id, current => ({ ...current, content: event.target.value }))} placeholder="写下这一刻的心情…（选填）" maxLength={1000} />
          {draft.files.length > 0 && <div className="activity-draft-photos">
            {draft.files.map((item, index) => <div className="activity-draft-photo" key={item.preview}>
              <img src={item.preview} alt={`待发布照片 ${index + 1}`} />
              <button type="button" onClick={() => removePostFile(activity.id, index)} aria-label="移除照片"><X size={13} /></button>
            </div>)}
          </div>}
          <div className="activity-composer-foot">
            <label className="activity-file-button">
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple onChange={event => { selectPostFiles(activity.id, event.target.files); event.target.value = ''; }} />
              <ImagePlus size={15} /><span>选择照片（{draft.files.length}/9）</span>
            </label>
            <Button size="sm" icon={Send} loading={postBusy === activity.id} onClick={() => submitPost(activity)}>发布照片</Button>
          </div>
        </div>
        {activity.posts.length > 0 ? <div className="activity-moment-list">
          {activity.posts.map(post => {
            const postImages = post.images.map((image, index) => ({ url: image.url, alt: `${post.user?.displayName || '同窗'} 分享的活动照片 ${index + 1}` }));
            return <div className="activity-moment" key={post.id}>
              <Avatar user={post.user} size="md" />
              <div className="activity-moment-body">
                <div className="activity-moment-head">
                  <div><b>{post.user?.displayName || '同窗'}</b><small>{date(post.createdAt, true)}</small></div>
                  {post.canDelete && <button type="button" className="text-button muted" onClick={() => removePost(activity, post)}>删除</button>}
                </div>
                {post.content && <p className="activity-moment-text">{post.content}</p>}
                {postImages.length > 0 && <div className={cn('activity-moment-photos', `count-${postImages.length}`)}>
                  {postImages.map((image, index) => <button type="button" key={image.url} onClick={() => openLightbox(postImages, index, `${post.user?.displayName || '同窗'} 的活动照片`)}>
                    <AuthImage url={image.url} alt={image.alt} />
                  </button>)}
                </div>}
              </div>
            </div>;
          })}
        </div> : <p className="activity-empty-note">还没有伙伴分享现场照片，来留下第一张回忆吧。</p>}
      </section>

      <section className="activity-guestbook">
        <div className="activity-section-head">
          <div><h3>留言板</h3><p>写下一句话，给这次活动加一点温度</p></div>
          <Badge tone="soft"><MessageCircle size={12} />{activity.comments.length} 条留言</Badge>
        </div>
        <div className="activity-comment-form">
          <input value={commentValue} onChange={event => setCommentDrafts(current => ({ ...current, [activity.id]: event.target.value }))} onKeyDown={event => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submitComment(activity); } }} placeholder="说点什么吧…" maxLength={500} />
          <Button size="sm" icon={Send} loading={commentBusy === activity.id} onClick={() => submitComment(activity)}>留言</Button>
        </div>
        {activity.comments.length > 0 ? <div className="activity-comments">
          {activity.comments.map(comment => <div className="activity-comment" key={comment.id}>
            <Avatar user={comment.user} size="sm" />
            <div className="activity-comment-body">
              <div className="activity-comment-head">
                <div><b>{comment.user?.displayName || '同窗'}</b><small>{date(comment.createdAt, true)}</small></div>
                {comment.canDelete && <button type="button" className="text-button muted" onClick={() => removeComment(activity, comment)}>删除</button>}
              </div>
              <p>{comment.content}</p>
            </div>
          </div>)}
        </div> : <p className="activity-empty-note">还没有留言，来做第一个留言的人吧。</p>}
      </section>
    </article>;
  };

  return <div className="page-enter activity-page">
    <div className="page-title-row">
      <div>
        <h1>活动</h1>
        <p>{me.role === 'ADMIN' ? '发布线下活动，收集大家的现场照片和留言，把共同的回忆好好留存。' : '一起走过的路、看过的风景，都在这里慢慢攒成我们的回忆。'}</p>
      </div>
      {me.role === 'ADMIN' && <Button icon={Plus} onClick={openCreate}>发布活动</Button>}
    </div>
    <div className="reading-toolbar card">
      <div className="segmented">
        <button type="button" className={tab === 'week' ? 'active' : ''} onClick={() => setTab('week')}>本周活动 <b>{weekList.length}</b></button>
        <button type="button" className={tab === 'past' ? 'active' : ''} onClick={() => setTab('past')}>往期回忆 <b>{pastList.length}</b></button>
      </div>
      <Button variant="ghost" size="sm" icon={RefreshCw} onClick={() => load()} loading={loading}>刷新活动</Button>
    </div>
    {loading && !data ? <PageLoading label="正在翻开我们的活动相册…" /> : !data ? <EmptyState icon={CalendarHeart} title="暂时无法加载活动" description="网络恢复后可以重新加载。" action={<Button variant="secondary" onClick={() => load()}>重新加载</Button>} /> : <div className="activity-feed">
      {tab === 'week' && <>
        {(data.thisWeek || []).map(renderActivity)}
        {(data.upcoming || []).length > 0 && <>
          <div className="activity-subhead"><span>即将开始</span><small>提前留出时间，一起出发</small></div>
          {data.upcoming.map(renderActivity)}
        </>}
        {weekList.length === 0 && <EmptyState icon={CalendarHeart} title="本周还没有活动安排" description={me.role === 'ADMIN' ? '点击右上角「发布活动」，把下一次相聚写进大家的期待里。' : '等管理员发布活动后，这里会出现本周的相聚安排；往期回忆也可以先翻一翻。'} action={me.role === 'ADMIN' ? <Button icon={Plus} onClick={openCreate}>发布活动</Button> : null} />}
      </>}
      {tab === 'past' && (pastList.length > 0 ? pastList.map(renderActivity) : <EmptyState icon={Camera} title="还没有往期回忆" description="每一次活动结束后，照片和留言都会慢慢攒成我们的回忆册。" />)}
    </div>}

    {editor && <Modal
      title={editor.mode === 'edit' ? '编辑活动' : '发布活动'}
      description="写下活动的时间、地点和介绍，上传海报和现场照片，邀请大家一起留下回忆。"
      width="760px"
      onClose={closeEditor}
      footer={<><Button variant="ghost" onClick={closeEditor}>取消</Button><Button type="submit" form="activity-editor-form" loading={saving} icon={Sparkles}>{editor.mode === 'edit' ? '保存修改' : '发布活动'}</Button></>}
    >
      <form id="activity-editor-form" className="form-grid" onSubmit={saveActivity}>
        <Field label="活动主题" required><input value={form.title} onChange={event => setForm({ ...form, title: event.target.value })} placeholder="例如：周末塘朗山徒步" maxLength={80} required /></Field>
        <div className="grid-2">
          <Field label="活动时间" required><input type="datetime-local" value={form.startsAt} onChange={event => setForm({ ...form, startsAt: event.target.value })} required /></Field>
          <Field label="活动地点" required><input value={form.locationName} onChange={event => setForm({ ...form, locationName: event.target.value })} placeholder="例如：塘朗山郊野公园" maxLength={120} required /></Field>
        </div>
        <Field label="详细地址" hint="选填，方便大家找到集合点"><input value={form.address} onChange={event => setForm({ ...form, address: event.target.value })} placeholder="例如：深圳市南山区龙珠大道" maxLength={200} /></Field>
        <div className="grid-2">
          <Field label="地图纬度" hint="选填 · -90 ~ 90"><input inputMode="decimal" value={form.latitude} onChange={event => setForm({ ...form, latitude: event.target.value })} placeholder="例如：22.5745" /></Field>
          <Field label="地图经度" hint="选填 · -180 ~ 180"><input inputMode="decimal" value={form.longitude} onChange={event => setForm({ ...form, longitude: event.target.value })} placeholder="例如：113.9962" /></Field>
        </div>
        <p className="activity-coord-hint"><MapPin size={14} /><span>填写高德 / 微信地图的经纬度后，学生可在地点旁一键打开地图查看位置；不填也可以正常展示地点名称。</span></p>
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
