import type {NextConfig} from 'next'

// Every page here depends on the logged-in customer, so nothing is prerendered.
const nextConfig: NextConfig = {
  // Previewed sites rely on folder URLs ending in "/" (/about/ -> about/index.html); keep them as they are.
  skipTrailingSlashRedirect: true,
}

export default nextConfig
