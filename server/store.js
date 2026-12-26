import bcrypt from 'bcryptjs';
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createSeedData, defaultAvatarUrl } from './seed.js';
import { round1, distributeSubItemScores } from './domain.js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const uid = prefix => `${prefix}_${crypto.randomUUID().replaceAll('-', '').slice(0, 16)}`;
export const now = () => new Date().toISOString();

export class Store {
  constructor(directory) {
    this.directory = directory || process.env.DATA_DIR || path.resolve(here, '../data');
    this.file = path.join(this.directory, 'db.json');
    this.data = null;
    this.queue = Promise.resolve();
  }

  async init() {
    await fs.mkdir(this.directory, { recursive: true });
    await fs.mkdir(path.join(this.directory, 'uploads'), { recursive: true });
    await fs.mkdir(path.join(this.directory, 'exports'), { recursive: true });
    try {
      this.data = JSON.parse(await fs.readFile(this.file, 'utf8'));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      this.data = createSeedData();
      await this.persist(this.data);
    }
    if (!this.data.group.examWeekEnd) {
      this.data.group.examWeekEnd = '2027-01-17';
      await this.persist(this.data);
    }
    if (!this.data.group.gapPlanStart || !this.data.group.gapPlanWeeks) {
      this.data.group.gapPlanStart = this.data.group.gapPlanStart || '2026-11-20';
      this.data.group.gapPlanWeeks = this.data.group.gapPlanWeeks || 9;
      await this.persist(this.data);
    }
    if (!this.data.migrations?.weeklyPointsCollections) {
      this.data.weeklyPlans ||= [];
      this.data.pointRequests ||= [];
      this.data.migrations = { ...(this.data.migrations || {}), weeklyPointsCollections: '2026-11-21' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.tasksCollections) {
      this.data.tasks ||= [];
      this.data.taskStatuses ||= [];
      this.data.migrations = { ...(this.data.migrations || {}), tasksCollections: '2026-11-22' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.sportsCollections) {
      const sportsSeed = createSeedData();
      this.data.sportProjects ||= sportsSeed.sportProjects;
      this.data.sportRecords ||= [];
      this.data.sportCompetitions ||= [];
      this.data.migrations = { ...(this.data.migrations || {}), sportsCollections: '2026-12-07' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.engagementCollections) {
      this.data.taskLikes ||= [];
      this.data.taskCompletionLikes ||= [];
      this.data.books ||= [];
      this.data.bookLikes ||= [];
      this.data.bookComments ||= [];
      this.data.workItems ||= [];
      this.data.migrations = { ...(this.data.migrations || {}), engagementCollections: '2026-12-12' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.notificationsCollections) {
      this.data.notifications ||= [];
      this.data.taskFeedbacks ||= [];
      this.data.sportRecordFeedbacks ||= [];
      this.data.migrations = { ...(this.data.migrations || {}), notificationsCollections: '2026-12-18' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.wechatMultiBindings) {
      (this.data.users || []).forEach(user => {
        const existing = Array.isArray(user.wechatBindings) ? user.wechatBindings.filter(item => item && item.openid) : [];
        if (!existing.length && user.wechatOpenId) {
          user.wechatBindings = [{ id: uid('wb'), openid: user.wechatOpenId, unionid: user.wechatUnionId || null, boundAt: user.wechatBoundAt || now() }];
        } else {
          user.wechatBindings = existing.map(item => ({ id: item.id || uid('wb'), openid: item.openid, unionid: item.unionid || null, boundAt: item.boundAt || user.wechatBoundAt || now() }));
        }
        const latest = user.wechatBindings[user.wechatBindings.length - 1] || null;
        user.wechatOpenId = latest ? latest.openid : null;
        user.wechatUnionId = latest ? (latest.unionid || null) : null;
        user.wechatBoundAt = latest ? (latest.boundAt || null) : null;
      });
      this.data.migrations = { ...(this.data.migrations || {}), wechatMultiBindings: '2026-12-18' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.projectsCollections) {
      this.data.projects ||= [];
      this.data.projectUpdates ||= [];
      this.data.projectComments ||= [];
      (this.data.workItems || []).forEach(item => {
        if (this.data.projects.some(project => project.id === item.id)) return;
        this.data.projects.push({
          id: item.id,
          ownerId: item.userId,
          name: item.title,
          description: item.description,
          plannedAt: item.plannedAt,
          closed: item.status === 'DONE',
          closedAt: item.completedAt || null,
          createdAt: item.createdAt,
          updatedAt: item.completedAt || null
        });
      });
      this.data.workItems = [];
      this.data.migrations = { ...(this.data.migrations || {}), projectsCollections: '2026-12-13' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.activityCollections) {
      this.data.activities ||= [];
      this.data.activityPosts ||= [];
      this.data.migrations = { ...(this.data.migrations || {}), activityCollections: '2026-12-19' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.activityTypes) {
      this.data.activityTypes = Array.isArray(this.data.activityTypes) ? this.data.activityTypes : [];
      (this.data.activities || []).forEach(activity => { if (!activity.type) activity.type = '运动'; });
      this.data.migrations = { ...(this.data.migrations || {}), activityTypes: '2026-12-19' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.peerQuestionCollections) {
      this.data.peerQuestions ||= [];
      this.data.peerAnswers ||= [];
      this.data.migrations = { ...(this.data.migrations || {}), peerQuestionCollections: '2026-12-26' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.peerAnswerFeedback) {
      this.data.peerAnswerFeedbacks ||= [];
      this.data.migrations = { ...(this.data.migrations || {}), peerAnswerFeedback: '2026-12-26' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.userAvatars) {
      (this.data.users || []).forEach(user => {
        const defaultUrl = defaultAvatarUrl(user);
        if (defaultUrl && !user.avatarUrl) user.avatarUrl = defaultUrl;
      });
      this.data.migrations = { ...(this.data.migrations || {}), userAvatars: '2026-12-12' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.historyMoralitySubjects) {
      const seed = createSeedData();
      const addedSubjects = seed.subjects.filter(subject => ['HISTORY', 'MORALITY'].includes(subject.code));
      addedSubjects.forEach(subject => {
        if (!this.data.subjects.some(item => item.code === subject.code)) this.data.subjects.push({ ...subject, sort: this.data.subjects.length + 1 });
      });
      const seedSubjectById = new Map(seed.subjects.map(subject => [subject.id, subject]));
      const addedSubjectIds = new Set(addedSubjects.map(subject => subject.id));
      const subjectIdFor = id => {
        const code = seedSubjectById.get(id)?.code;
        return code ? this.data.subjects.find(subject => subject.code === code)?.id : null;
      };
      seed.assessments.filter(item => addedSubjectIds.has(item.subjectId)).forEach(item => {
        const subjectId = subjectIdFor(item.subjectId);
        if (subjectId && !this.data.assessments.some(row => row.id === item.id)) this.data.assessments.push({ ...item, subjectId });
      });
      seed.targets.filter(item => addedSubjectIds.has(item.subjectId)).forEach(item => {
        const subjectId = subjectIdFor(item.subjectId);
        if (subjectId && !this.data.targets.some(row => row.id === item.id)) this.data.targets.push({ ...item, subjectId });
      });
      this.data.snapshots.forEach(snapshot => {
        const seedSnapshot = seed.snapshots.find(row => row.userId === snapshot.userId && row.weekStart === '2026-11-09');
        if (!seedSnapshot) return;
        snapshot.subjectGaps ||= {};
        addedSubjects.forEach(subject => { snapshot.subjectGaps[subject.id] = seedSnapshot.subjectGaps[subject.id]; });
        snapshot.gap = seedSnapshot.gap;
      });
      this.data.migrations = { ...(this.data.migrations || {}), historyMoralitySubjects: '2026-12-12' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.historyMoralityQuestionBank) {
      const seed = createSeedData();
      const addedCodes = new Set(['HISTORY', 'MORALITY']);
      const seedSubjectById = new Map(seed.subjects.map(subject => [subject.id, subject]));
      seed.questions.filter(question => addedCodes.has(seedSubjectById.get(question.subjectId)?.code)).forEach(question => {
        const seedSubject = seedSubjectById.get(question.subjectId);
        const subject = this.data.subjects.find(item => item.code === seedSubject.code);
        if (!subject) return;
        const seedSubItem = seedSubject.subItems.find(item => item.id === question.subItemId);
        const subItem = subject.subItems.find(item => item.name === seedSubItem?.name) || subject.subItems[0];
        const nextQuestion = {
          ...question,
          subjectId: subject.id,
          subItemId: subItem?.id ?? question.subItemId,
          knowledge: subItem?.name ?? question.knowledge
        };
        const exists = this.data.questions.some(item => item.id === nextQuestion.id || item.canonicalId === nextQuestion.canonicalId);
        if (!exists) this.data.questions.push(nextQuestion);
      });
      this.data.migrations = { ...(this.data.migrations || {}), historyMoralityQuestionBank: '2026-12-12' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.weeklyGapBaseline) {
      const targets = new Map(this.data.targets.filter(item => item.status === 'ACTIVE').map(item => [`${item.userId}:${item.subjectId}`, item]));
      const currentScores = new Map();
      this.data.assessments
        .filter(item => item.status === 'EFFECTIVE' && item.kind !== 'BASELINE')
        .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt) || new Date(b.createdAt) - new Date(a.createdAt))
        .forEach(item => { const key = `${item.userId}:${item.subjectId}`; if (!currentScores.has(key)) currentScores.set(key, item); });
      this.data.snapshots
        .filter(snapshot => snapshot.id?.startsWith('snapshot_') && snapshot.weekStart === '2026-11-09')
        .forEach(snapshot => {
          const subjectGaps = {}; let gap = 0;
          this.data.subjects.forEach(subject => {
            const target = targets.get(`${snapshot.userId}:${subject.id}`);
            const current = currentScores.get(`${snapshot.userId}:${subject.id}`);
            if (!target || !current) return;
            const subjectGap = Math.max(0, Number(target.targetScore) - Number(current.score));
            subjectGaps[subject.id] = round1(subjectGap);
            gap += subjectGap;
          });
          snapshot.subjectGaps = subjectGaps;
          snapshot.gap = round1(gap);
        });
      this.data.migrations = { ...(this.data.migrations || {}), weeklyGapBaseline: '2026-11-20' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.wangEnglishBaseline59p5) {
      const target = this.data.targets.find(item => item.userId === 'user_wang' && item.subjectId === 'sub_english' && item.status === 'ACTIVE');
      if (target && Number(target.baselineScore) === 59.1) {
        target.baselineScore = 59.5;
        const assessment = this.data.assessments.find(item => item.id === target.baselineAssessmentId);
        if (assessment) assessment.score = 59.5;
        await this.persist(this.data);
      }
      this.data.migrations = { ...(this.data.migrations || {}), wangEnglishBaseline59p5: '2026-11-20' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.zhangChineseBaseline77p5) {
      const target = this.data.targets.find(item => item.userId === 'user_zhang' && item.subjectId === 'sub_chinese' && item.status === 'ACTIVE');
      if (target && Number(target.baselineScore) === 77) {
        target.baselineScore = 77.5;
        const assessment = this.data.assessments.find(item => item.id === target.baselineAssessmentId);
        if (assessment) assessment.score = 77.5;
      }
      this.data.migrations = { ...(this.data.migrations || {}), zhangChineseBaseline77p5: '2026-11-20' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.subItemScoresInitialized) {
      const subjectMap = new Map(this.data.subjects.map(subject => [subject.id, subject]));
      this.data.assessments.forEach(assessment => {
        if (assessment.subItemScores) return;
        const subject = subjectMap.get(assessment.subjectId);
        if (!subject || assessment.score == null) return;
        assessment.subItemScores = distributeSubItemScores(subject, assessment.score);
      });
      this.data.targets.forEach(target => {
        if (target.subItemTargets) return;
        const subject = subjectMap.get(target.subjectId);
        if (!subject || target.targetScore == null) return;
        target.subItemTargets = distributeSubItemScores(subject, target.targetScore);
      });
      this.data.migrations = { ...(this.data.migrations || {}), subItemScoresInitialized: '2026-11-20' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.studentPasswordsReset1) {
      const hash = bcrypt.hashSync('1', 10);
      this.data.users.filter(user => user.role === 'STUDENT' && user.status === 'ACTIVE').forEach(user => { user.passwordHash = hash; });
      this.data.migrations = { ...(this.data.migrations || {}), studentPasswordsReset1: '2026-11-20' };
      await this.persist(this.data);
    }
    if (!this.data.migrations?.baselineAdjustedSnapshotSync20261120) {
      const targets = new Map(this.data.targets.filter(item => item.status === 'ACTIVE').map(item => [`${item.userId}:${item.subjectId}`, item]));
      const currentScores = new Map();
      this.data.assessments
        .filter(item => item.status === 'EFFECTIVE' && item.kind !== 'BASELINE')
        .sort((a, b) => new Date(b.occurredAt) - new Date(a.occurredAt) || new Date(b.createdAt) - new Date(a.createdAt))
        .forEach(item => { const key = `${item.userId}:${item.subjectId}`; if (!currentScores.has(key)) currentScores.set(key, item); });
      this.data.snapshots
        .filter(snapshot => snapshot.id?.startsWith('snapshot_') && snapshot.weekStart === '2026-11-09')
        .forEach(snapshot => {
          const subjectGaps = {}; let gap = 0;
          this.data.subjects.forEach(subject => {
            const target = targets.get(`${snapshot.userId}:${subject.id}`);
            const current = currentScores.get(`${snapshot.userId}:${subject.id}`);
            if (!target || !current) return;
            const subjectGap = Math.max(0, Number(target.targetScore) - Number(current.score));
            subjectGaps[subject.id] = round1(subjectGap);
            gap += subjectGap;
          });
          snapshot.subjectGaps = subjectGaps;
          snapshot.gap = round1(gap);
        });
      this.data.migrations = { ...(this.data.migrations || {}), baselineAdjustedSnapshotSync20261120: '2026-11-20' };
      await this.persist(this.data);
    }
    return this;
  }

  async persist(data) {
    const temporary = `${this.file}.${process.pid}.tmp`;
    await fs.writeFile(temporary, JSON.stringify(data, null, 2), 'utf8');
    await fs.rename(temporary, this.file);
  }

  async transaction(mutator) {
    const operation = this.queue.catch(() => {}).then(async () => {
      const draft = structuredClone(this.data);
      const result = await mutator(draft);
      await this.persist(draft);
      this.data = draft;
      return result;
    });
    this.queue = operation;
    return operation;
  }
}
