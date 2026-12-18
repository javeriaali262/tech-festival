export const navigationByRole = {
  Participant: [
    ['Participant Dashboard', '/participant'],
    ['My Entries', '/participant/entries'],
    ['My Teams', '/participant/teams'],
    ['Invitations', '/participant/invitations'],
    ['Notices', '/participant/notices'],
    ['My Profile', '/profile'],
  ],
  Organizer: [
    ['Organizer Dashboard', '/organizer'],
    ['Manage Events', '/manage-events'],
    ['Event Registrations', '/organizer/registrations'],
  ],
  Admin: [['Admin Dashboard', '/admin'], ['Users', '/users']],
  Judge: [['My identity', '/']],
}

export function homeForRole(role) {
  return ({ Participant:'/participant', Organizer:'/organizer', Admin:'/admin', Judge:'/' })[role] || '/'
}

export function hasRoleAccess(user, roles) {
  return Boolean(user && roles.includes(user.role))
}
