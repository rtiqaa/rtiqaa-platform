import { LibraryResourcePreview } from './LibraryResourcePreview';

import { Modal } from '../../components/Modal';

import type { DigitalLibraryPageModel } from '../DigitalLibraryPage';

export const renderLibraryPreview = (model: DigitalLibraryPageModel) => {
  const {
    previewResource,
    setPreviewResource,
    handleRecordActivity,
    handleDownloadResource,
    handleClosePreview,
    getTypeBadgeColor,
  } = model;
  return (
    previewResource && (
      <Modal isOpen onClose={handleClosePreview} title={previewResource.title} maxWidth="lg">
        <LibraryResourcePreview
          previewResource={previewResource}
          getTypeBadgeColor={getTypeBadgeColor}
          handleRecordActivity={handleRecordActivity}
          handleDownloadResource={handleDownloadResource}
          onDismiss={() => setPreviewResource(null)}
        />
      </Modal>
    )
  );
};
