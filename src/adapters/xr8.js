// Thin adapter: turns 8th Wall XrController output into domain poses.
export function createXr8Adapter({ XR8, canvas, onPose, onStatus, onError }) {
  const poseModule = {
    name: 'slam-web-poc-pose',
    onUpdate: ({ processCpuResult }) => {
      const reality = processCpuResult && processCpuResult.reality;
      if (!reality || !reality.position || !reality.rotation) return;
      onPose({
        position: { ...reality.position },
        rotation: { ...reality.rotation },
        trackingStatus: reality.trackingStatus,
        trackingReason: reality.trackingReason,
        t: Date.now(),
      });
    },
    onCameraStatusChange: ({ status }) => onStatus && onStatus(`camera: ${status}`),
    onException: (error) => onError && onError(error),
  };

  return {
    start() {
      XR8.XrController.configure({ scale: 'absolute', disableWorldTracking: false });
      XR8.addCameraPipelineModules([
        XR8.GlTextureRenderer.pipelineModule(),
        XR8.XrController.pipelineModule(),
        poseModule,
      ]);
      XR8.run({ canvas });
    },
  };
}
