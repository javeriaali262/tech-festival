export const navigationByRole = {
  Participant: [['Participant Dashboard', '/participant'], ['My Profile', '/profile']],
  Organizer: [['Organizer Dashboard', '/organizer'], ['Manage Events', '/manage-events']],
  Admin: [['Admin Dashboard', '/admin'], ['Users', '/users']],
  Judge: [['My identity', '/']],
}

export function homeForRole(role) {
  return ({ Participant:'/participant', Organizer:'/organizer', Admin:'/admin', Judge:'/' })[role] || '/'
}

export function hasRoleAccess(user, roles) {
  return Boolean(user && roles.includes(user.role))
}
