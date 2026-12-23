// geoip-lite 1.4.10's updater calls ip-address v5's bigInteger(), removed in 10.x.
// The override installs 10.7.8 for its security fix, so restore the name for the updater.
function patchIpAddress() {
  const { Address4 } = require('ip-address')
  if (typeof Address4.prototype.bigInteger !== 'function') {
    Address4.prototype.bigInteger = function () {
      return this.bigInt().toString()
    }
  }
}

if (require.main === module) {
  patchIpAddress()
  require('geoip-lite/scripts/updatedb.js')
}

module.exports = { patchIpAddress }
