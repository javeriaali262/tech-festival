import test from 'node:test'
import assert from 'node:assert/strict'
import { hasRoleAccess, homeForRole, navigationByRole } from '../src/access.js'

const expectedRoutes = {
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

test('each role sees only its own dashboard links and receives its matching landing page', () => {
  for (const [role, routes] of Object.entries(expectedRoutes)) {
    assert.deepEqual(navigationByRole[role], routes)
    assert.equal(homeForRole(role), routes[0][1])
    for (const otherRole of Object.keys(expectedRoutes)) {
      assert.equal(hasRoleAccess({ role }, [otherRole]), role === otherRole)
    }
  }
  assert.deepEqual(navigationByRole.Unknown, undefined)
  assert.equal(homeForRole('Unknown'), '/')
  assert.equal(hasRoleAccess(null, ['Admin']), false)
})
