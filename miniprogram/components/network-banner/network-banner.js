Component({
  data: { offline: false },
  lifetimes: {
    attached() {
      wx.getNetworkType({
        success: res => this.setData({ offline: res.networkType === 'none' })
      });
      this.onChange = res => this.setData({ offline: !res.isConnected });
      wx.onNetworkStatusChange(this.onChange);
    },
    detached() {
      if (this.onChange && wx.offNetworkStatusChange) wx.offNetworkStatusChange(this.onChange);
    }
  }
});
