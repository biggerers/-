const isTestAccount = user => Boolean(user) && String(user.account || '').trim().toLowerCase() === 'test';

module.exports = { isTestAccount };
