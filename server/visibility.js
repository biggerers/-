export const TEST_ACCOUNT = 'test';

export function isTestAccount(user) {
  return Boolean(user) && String(user.account || '').trim().toLowerCase() === TEST_ACCOUNT;
}

function withoutUsers(items, testIds, keys) {
  if (!Array.isArray(items)) return items || [];
  return items.filter(item => item && !keys.some(key => testIds.has(item[key])));
}

export function scopeDataForViewer(data, viewer) {
  if (!data || !viewer) return data;
  const testIds = new Set((data.users || []).filter(isTestAccount).map(user => user.id));
  const viewerIsTest = isTestAccount(viewer);
  const scoped = { ...data };

  if (viewerIsTest) {
    const books = (data.books || []).filter(book => book.ownerId === viewer.id);
    const bookIds = new Set(books.map(book => book.id));
    const projects = (data.projects || []).filter(project => project.ownerId === viewer.id);
    const projectIds = new Set(projects.map(project => project.id));
    scoped.books = books;
    scoped.bookLikes = (data.bookLikes || []).filter(item => bookIds.has(item.bookId));
    scoped.bookComments = (data.bookComments || []).filter(item => bookIds.has(item.bookId));
    scoped.projects = projects;
    scoped.projectUpdates = (data.projectUpdates || []).filter(item => projectIds.has(item.projectId));
    scoped.projectComments = (data.projectComments || []).filter(item => projectIds.has(item.projectId));
    const questionIds = new Set((data.peerQuestions || []).filter(item => item.authorId === viewer.id).map(item => item.id));
    scoped.peerQuestions = (data.peerQuestions || []).filter(item => questionIds.has(item.id));
    scoped.peerAnswers = (data.peerAnswers || []).filter(item => questionIds.has(item.questionId));
    scoped.peerAnswerFeedbacks = (data.peerAnswerFeedbacks || []).filter(item => questionIds.has(item.questionId));
    scoped.activityPosts = [];
    scoped.activityLikes = (data.activityLikes || []).filter(item => item.userId === viewer.id);
    return scoped;
  }

  if (!testIds.size) return data;

  const taskIds = new Set(
    (data.tasks || [])
      .filter(task => !testIds.has(task.ownerId) && !testIds.has(task.createdBy))
      .map(task => task.id)
  );
  const sportProjectIds = new Set(
    (data.sportProjects || [])
      .filter(project => !testIds.has(project.ownerId) && !testIds.has(project.createdBy))
      .map(project => project.id)
  );
  const sportRecordIds = new Set(
    (data.sportRecords || [])
      .filter(record => sportProjectIds.has(record.projectId) && !testIds.has(record.userId) && !testIds.has(record.createdBy))
      .map(record => record.id)
  );
  const wrongQuestionIds = new Set(
    (data.wrongQuestions || []).filter(item => !testIds.has(item.userId)).map(item => item.id)
  );
  const bookIds = new Set(
    (data.books || []).filter(book => !testIds.has(book.ownerId) && !testIds.has(book.createdBy)).map(book => book.id)
  );
  const projectIds = new Set(
    (data.projects || []).filter(project => !testIds.has(project.ownerId) && !testIds.has(project.createdBy)).map(project => project.id)
  );
  const questionIds = new Set(
    (data.peerQuestions || []).filter(question => !testIds.has(question.authorId)).map(question => question.id)
  );
  const activityIds = new Set(
    (data.activities || []).filter(activity => !testIds.has(activity.createdBy) && !testIds.has(activity.updatedBy)).map(activity => activity.id)
  );

  scoped.users = (data.users || []).filter(user => !testIds.has(user.id));
  scoped.tasks = (data.tasks || [])
    .filter(task => taskIds.has(task.id))
    .map(task => {
      if (!Array.isArray(task.recipients) || !task.recipients.some(id => testIds.has(id))) return task;
      return { ...task, recipients: task.recipients.filter(id => !testIds.has(id)) };
    });
  scoped.taskStatuses = withoutUsers(data.taskStatuses, testIds, ['userId']);
  scoped.taskLikes = withoutUsers(data.taskLikes, testIds, ['userId']);
  scoped.taskDislikes = withoutUsers(data.taskDislikes, testIds, ['userId']);
  scoped.taskFeedbacks = (data.taskFeedbacks || []).filter(item => taskIds.has(item.taskId) && !testIds.has(item.userId));
  scoped.taskCompletionLikes = (data.taskCompletionLikes || []).filter(item => taskIds.has(item.taskId) && !testIds.has(item.userId) && !testIds.has(item.targetUserId));
  scoped.taskCompletionDislikes = (data.taskCompletionDislikes || []).filter(item => taskIds.has(item.taskId) && !testIds.has(item.userId) && !testIds.has(item.targetUserId));

  scoped.assessments = withoutUsers(data.assessments, testIds, ['userId']);
  scoped.targets = withoutUsers(data.targets, testIds, ['userId']);
  scoped.snapshots = withoutUsers(data.snapshots, testIds, ['userId']);
  scoped.scoreRequests = withoutUsers(data.scoreRequests, testIds, ['userId']);
  scoped.exams = withoutUsers(data.exams, testIds, ['userId']);
  scoped.wrongQuestions = (data.wrongQuestions || []).filter(item => wrongQuestionIds.has(item.id));
  scoped.wrongHelps = (data.wrongHelps || [])
    .filter(help => wrongQuestionIds.has(help.wrongQuestionId) && !testIds.has(help.helperId))
    .map(help => Array.isArray(help.flowers)
      ? { ...help, flowers: help.flowers.filter(flower => !testIds.has(flower.userId)) }
      : help);
  scoped.helpRequests = (data.helpRequests || []).filter(item => !testIds.has(item.fromUserId) && !testIds.has(item.toUserId));
  scoped.pointRequests = withoutUsers(data.pointRequests, testIds, ['userId']);
  scoped.weeklyPlans = withoutUsers(data.weeklyPlans, testIds, ['userId']);
  scoped.exports = withoutUsers(data.exports, testIds, ['userId']);
  scoped.exportItems = withoutUsers(data.exportItems, testIds, ['userId']);

  scoped.sportProjects = (data.sportProjects || []).filter(project => sportProjectIds.has(project.id));
  scoped.sportRecords = (data.sportRecords || []).filter(record => sportRecordIds.has(record.id));
  scoped.sportRecordLikes = (data.sportRecordLikes || []).filter(item => sportRecordIds.has(item.recordId) && !testIds.has(item.userId));
  scoped.sportRecordDislikes = (data.sportRecordDislikes || []).filter(item => sportRecordIds.has(item.recordId) && !testIds.has(item.userId));
  scoped.sportRecordFeedbacks = (data.sportRecordFeedbacks || []).filter(item => sportRecordIds.has(item.recordId) && !testIds.has(item.userId));
  scoped.sportCompetitions = (data.sportCompetitions || []).filter(item => sportProjectIds.has(item.projectId) && !testIds.has(item.createdBy));

  scoped.books = (data.books || []).filter(book => bookIds.has(book.id));
  scoped.bookLikes = (data.bookLikes || []).filter(item => bookIds.has(item.bookId) && !testIds.has(item.userId));
  scoped.bookComments = (data.bookComments || []).filter(item => bookIds.has(item.bookId) && !testIds.has(item.userId) && !testIds.has(item.replyToUserId));

  scoped.projects = (data.projects || []).filter(project => projectIds.has(project.id));
  scoped.projectUpdates = (data.projectUpdates || []).filter(item => projectIds.has(item.projectId) && !testIds.has(item.authorId));
  scoped.projectComments = (data.projectComments || []).filter(item => projectIds.has(item.projectId) && !testIds.has(item.userId) && !testIds.has(item.replyToUserId));
  scoped.peerQuestions = (data.peerQuestions || []).filter(question => questionIds.has(question.id));
  scoped.peerAnswers = (data.peerAnswers || []).filter(item => questionIds.has(item.questionId) && !testIds.has(item.userId));
  const peerAnswerIds = new Set(scoped.peerAnswers.map(item => item.id));
  scoped.peerAnswerFeedbacks = (data.peerAnswerFeedbacks || []).filter(item => peerAnswerIds.has(item.answerId) && !testIds.has(item.userId));

  scoped.activities = (data.activities || []).filter(activity => activityIds.has(activity.id));
  scoped.activityPosts = (data.activityPosts || []).filter(item => activityIds.has(item.activityId) && !testIds.has(item.userId));
  scoped.activityLikes = (data.activityLikes || []).filter(item => activityIds.has(item.activityId) && !testIds.has(item.userId));

  scoped.notifications = (data.notifications || []).filter(item => !testIds.has(item.actorId) && !testIds.has(item.userId));
  scoped.auditLogs = (data.auditLogs || []).filter(log => !testIds.has(log.actorId) && !testIds.has(log.entityId));

  return scoped;
}
