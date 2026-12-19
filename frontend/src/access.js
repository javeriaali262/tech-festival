export const navigationByRole = {
  Participant: [
    ['Participant Dashboard', '/participant'],
    ['My Entries', '/participant/entries'],
    ['My Teams', '/participant/teams'],
    ['Invitations', '/participant/invitations'],
    ['Notices', '/participant/notices'],
    ['My Sessions', '/participant/sessions'],
    ['My Statements', '/participant/statements'],
    ['My Profile', '/profile'],
  ],
  Organizer: [
    ['Organizer Dashboard', '/organizer'],
    ['Manage Events', '/manage-events'],
    ['Event Registrations', '/organizer/registrations'],
    ['Program & Judging', '/organizer/program'],
  ],
  Admin: [['Admin Dashboard', '/admin'], ['Users', '/users'], ['Operations', '/admin/operations']],
  Judge: [['Judge Dashboard', '/judge']],
}

export function homeForRole(role) {
  return ({ Participant:'/participant', Organizer:'/organizer', Admin:'/admin', Judge:'/judge' })[role] || '/'
}

export function hasRoleAccess(user, roles) {
  return Boolean(user && roles.includes(user.role))
}
