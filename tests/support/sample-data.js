// Sample workspace used ONLY by the tests (never shipped to the website).
// It gives the pure logic in js/core.js a realistic team, projects, tasks and
// reservations to work on. Dates are relative to `now`.
'use strict';

const C = require('../../js/core.js');

function createSeed(now) {
  now = now || new Date();
  var today = C.toISODate(now);
  var iso = function (minutesAgo) { return new Date(now.getTime() - minutesAgo * 60000).toISOString(); };

  var developers = [
    { id: 'dev-mohammed', name: 'محمد شنعيف', role: 'تطوير Flutter', isLead: false, availability: 'focused', availabilityUpdatedAt: iso(25), telegram: '', photo: '' },
    { id: 'dev-hadel', name: 'هديل', role: 'تطوير Flutter', isLead: false, availability: 'available', availabilityUpdatedAt: iso(70), telegram: '', photo: '' },
    { id: 'dev-marwa', name: 'مروة', role: 'تطوير Flutter', isLead: false, availability: 'focused', availabilityUpdatedAt: iso(140), telegram: '', photo: '' },
    { id: 'dev-hamza', name: 'حمزة', role: 'تطوير Flutter', isLead: false, availability: 'away', availabilityUpdatedAt: iso(40), telegram: '', photo: '' }
  ];

  // Sample responsibility roles. These exist only in fresh sample data;
  // previously saved projects are never given roles automatically.
  var projects = [
    { id: 'prj-customer', name: 'تطبيق العملاء', description: 'تطبيق Flutter للعملاء: التسجيل، الطلبات، والإشعارات.', status: 'active', createdAt: iso(60 * 24 * 40), primaryDeveloperId: 'dev-hadel', backupDeveloperId: 'dev-marwa' },
    { id: 'prj-admin', name: 'لوحة الإدارة', description: 'تطبيق Flutter Web لإدارة المحتوى والتقارير.', status: 'active', createdAt: iso(60 * 24 * 30), primaryDeveloperId: 'dev-marwa', backupDeveloperId: 'dev-hamza' },
    { id: 'prj-courier', name: 'تطبيق المندوبين', description: 'تطبيق ميداني لاستلام الطلبات وتسجيل التسليم.', status: 'active', createdAt: iso(60 * 24 * 20), primaryDeveloperId: 'dev-hamza', backupDeveloperId: 'dev-mohammed' }
  ];

  // Sample estimates in minutes (planning estimates, not tracked time).
  var ESTIMATES = {
    'tsk-otp': 360, 'tsk-cart': 240, 'tsk-push': 180, 'tsk-pay-tests': 90, 'tsk-sales': 300,
    'tsk-pdf': 150, 'tsk-roles': 120, 'tsk-orders-ui': 270, 'tsk-delivery-api': 105, 'tsk-map': 480
  };

  function task(id, projectId, assigneeId, status, title, dueOffset, updatedMinutesAgo, extra) {
    var t = {
      id: id, projectId: projectId, assigneeId: assigneeId, status: status, title: title,
      description: '', blocker: '', due: C.addDays(today, dueOffset),
      estimateMinutes: Object.prototype.hasOwnProperty.call(ESTIMATES, id) ? ESTIMATES[id] : null,
      endpoints: [],
      createdAt: iso(updatedMinutesAgo + 60 * 24 * 3), updatedAt: iso(updatedMinutesAgo)
    };
    if (extra) for (var k in extra) if (Object.prototype.hasOwnProperty.call(extra, k)) t[k] = extra[k];
    return t;
  }

  var tasks = [
    task('tsk-otp', 'prj-customer', 'dev-mohammed', 'in_progress', 'تسجيل الدخول برمز التحقق (OTP)', 3, 35,
      { description: 'ربط شاشة إدخال الرمز بواجهة التحقق ومعالجة انتهاء صلاحية الرمز.' }),
    task('tsk-cart', 'prj-customer', 'dev-hadel', 'in_progress', 'شاشة سلة المشتريات', 5, 90,
      { description: 'تعديل الكميات، حذف المنتجات، وحساب الإجمالي محلياً.' }),
    task('tsk-push', 'prj-customer', 'dev-marwa', 'done', 'إعداد الإشعارات الفورية', -2, 60 * 26),
    task('tsk-pay-tests', 'prj-customer', 'dev-hadel', 'todo', 'اختبارات واجهة شاشة الدفع', -1, 60 * 30,
      { description: 'اختبارات Widget لحالات نجاح الدفع وفشله.' }),
    task('tsk-sales', 'prj-admin', 'dev-marwa', 'in_progress', 'جدول تقارير المبيعات', 4, 150,
      { description: 'فلترة حسب التاريخ وترقيم الصفحات.' }),
    task('tsk-pdf', 'prj-admin', 'dev-hamza', 'blocked', 'تصدير التقارير بصيغة PDF', 1, 50,
      { blocker: 'بانتظار توثيق واجهة تصدير التقارير من فريق الخادم.' }),
    task('tsk-roles', 'prj-admin', 'dev-mohammed', 'todo', 'مراجعة صلاحيات المستخدمين في اللوحة', 7, 60 * 20),
    task('tsk-orders-ui', 'prj-courier', 'dev-hadel', 'done', 'تصميم شاشة قائمة الطلبات', -4, 60 * 50),
    task('tsk-delivery-api', 'prj-courier', 'dev-marwa', 'done', 'ربط واجهة تسجيل التسليم', -1, 60 * 22),
    task('tsk-map', 'prj-courier', 'dev-hamza', 'todo', 'عرض نقاط التسليم على الخريطة', 10, 60 * 8)
  ];

  function reservation(id, projectId, method, path, scope, developerId, status, minutesAgo) {
    return {
      id: id, projectId: projectId, method: method, path: path, scope: scope, developerId: developerId,
      status: status, createdAt: iso(minutesAgo), releasedAt: status === 'released' ? iso(Math.max(1, minutesAgo - 600)) : ''
    };
  }

  var reservations = [
    reservation('res-otp', 'prj-customer', 'POST', '/api/v1/auth/otp/verify', 'التحقق من رمز OTP', 'dev-mohammed', 'active', 60 * 5),
    reservation('res-cart', 'prj-customer', 'GET', '/api/v1/cart', 'عرض السلة وتحديث الكميات', 'dev-hadel', 'active', 60 * 9),
    reservation('res-sales-filter', 'prj-admin', 'GET', '/api/v1/reports/sales', 'فلترة التقارير حسب التاريخ', 'dev-marwa', 'active', 60 * 7),
    reservation('res-sales-paging', 'prj-admin', 'GET', '/api/v1/reports/sales', 'ترقيم الصفحات (Pagination)', 'dev-hamza', 'active', 60 * 3),
    reservation('res-delivery', 'prj-courier', 'PATCH', '/api/v1/deliveries/{id}/status', 'تحديث حالة التسليم', 'dev-marwa', 'released', 60 * 48)
  ];

  return {
    version: C.SCHEMA_VERSION,
    developers: developers,
    projects: projects,
    tasks: tasks,
    reservations: reservations
  };
}

module.exports = { createSeed };
