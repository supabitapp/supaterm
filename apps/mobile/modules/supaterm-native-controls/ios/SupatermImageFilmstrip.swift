import ImageIO
import UIKit

final class SupatermImageFilmstrip: UICollectionView, UICollectionViewDataSource, UICollectionViewDelegate {
  private let labels: [String]
  private let thumbnail: (Int) -> UIImage?
  private let file: (Int) -> URL?
  private let navigate: (Int) -> Void
  private var current: Int
  private var lastWidth: CGFloat = 0
  private let registration: UICollectionView.CellRegistration<ThumbnailCell, Int>

  init(labels: [String], index: Int, thumbnail: @escaping (Int) -> UIImage?,
       file: @escaping (Int) -> URL?, navigate: @escaping (Int) -> Void) {
    self.labels = labels
    self.thumbnail = thumbnail
    self.file = file
    self.navigate = navigate
    current = index
    registration = UICollectionView.CellRegistration { cell, _, index in
      cell.accessibilityLabel = labels[index]
      cell.accessibilityValue = "\(index + 1)/\(labels.count)"
      cell.show(thumbnail(index), file: file(index))
    }
    let layout = UICollectionViewFlowLayout()
    layout.scrollDirection = .horizontal
    layout.itemSize = CGSize(width: 48, height: 48)
    layout.minimumLineSpacing = 2
    super.init(frame: .zero, collectionViewLayout: layout)
    backgroundColor = .clear
    contentInsetAdjustmentBehavior = .never
    showsHorizontalScrollIndicator = false
    dataSource = self
    delegate = self
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { nil }

  override func layoutSubviews() {
    super.layoutSubviews()
    guard bounds.width > 0, bounds.width != lastWidth else { return }
    lastWidth = bounds.width
    let inset = max(0, (bounds.width - collectionViewLayout.collectionViewContentSize.width) / 2)
    contentInset = UIEdgeInsets(top: 0, left: inset, bottom: 0, right: inset)
    select(current, animated: false)
  }

  func select(_ index: Int, animated: Bool) {
    current = index
    guard lastWidth > 0 else { return }
    selectItem(at: IndexPath(item: index, section: 0), animated: animated, scrollPosition: .centeredHorizontally)
  }

  func refresh(_ index: Int) {
    let path = IndexPath(item: index, section: 0)
    if let cell = cellForItem(at: path) as? ThumbnailCell {
      cell.show(thumbnail(index), file: file(index))
    }
  }

  func collectionView(_ collectionView: UICollectionView, numberOfItemsInSection section: Int) -> Int {
    labels.count
  }

  func collectionView(_ collectionView: UICollectionView, cellForItemAt path: IndexPath) -> UICollectionViewCell {
    dequeueConfiguredReusableCell(using: registration, for: path, item: path.item)
  }

  func collectionView(_ collectionView: UICollectionView, didSelectItemAt path: IndexPath) {
    navigate(path.item)
  }
}

private final class ThumbnailCell: UICollectionViewCell {
  private let picture = UIImageView()
  private var loading: Task<Void, Never>?

  override init(frame: CGRect) {
    super.init(frame: frame)
    isAccessibilityElement = true
    picture.frame = bounds.insetBy(dx: 2, dy: 2)
    picture.contentMode = .scaleAspectFit
    picture.backgroundColor = UIColor(white: 0.12, alpha: 0.94)
    picture.clipsToBounds = true
    picture.layer.cornerRadius = 8
    picture.layer.borderColor = UIColor.white.cgColor
    contentView.addSubview(picture)
    updateSelection()
  }

  @available(*, unavailable)
  required init?(coder: NSCoder) { nil }

  override var isSelected: Bool { didSet { updateSelection() } }

  private func updateSelection() {
    picture.layer.borderWidth = isSelected ? 2 : 0
    picture.alpha = isSelected ? 1 : 0.76
    accessibilityTraits = isSelected ? [.button, .selected] : .button
  }

  func show(_ preview: UIImage?, file: URL?) {
    loading?.cancel()
    picture.image = preview ?? UIImage(systemName: "photo")
    picture.tintColor = .secondaryLabel
    guard preview == nil, let file else { return }
    loading = Task { [weak self] in
      let image = await Task.detached(priority: .utility) {
        guard let source = CGImageSourceCreateWithURL(file as CFURL, nil) else { return nil as CGImage? }
        return CGImageSourceCreateThumbnailAtIndex(source, 0, [
          kCGImageSourceCreateThumbnailFromImageAlways: true,
          kCGImageSourceCreateThumbnailWithTransform: true,
          kCGImageSourceThumbnailMaxPixelSize: 144,
        ] as CFDictionary)
      }.value
      guard !Task.isCancelled, let image else { return }
      self?.picture.image = UIImage(cgImage: image)
    }
  }
}
