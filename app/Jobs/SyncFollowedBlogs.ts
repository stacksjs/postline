import { Job } from '@stacksjs/queue'
import { followedBlogs } from '../Services/FollowedBlogService'
import { withHeartbeat } from '../Support/heartbeat'

export default new Job({
  name: 'SyncFollowedBlogs',
  description: 'Poll active followed blogs and refresh articles for the personalized timeline.',
  tries: 1,
  backoff: 60,
  handle: async () => await withHeartbeat('SyncFollowedBlogs', async () => {
    await followedBlogs.syncAll()
  }),
})
