package storage

import (
	"context"
	"fmt"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/s3"
	"github.com/google/uuid"
)

func (s *DualStorage) DeleteGroupObjects(ctx context.Context, groupID string) error {
	id, err := uuid.Parse(groupID)
	if err != nil {
		return err
	}
	for _, folder := range []string{"thumbs", "previews"} {
		prefix := folder + "/" + id.String() + "/"
		pages := s3.NewListObjectsV2Paginator(s.supabaseClient, &s3.ListObjectsV2Input{
			Bucket: aws.String(s.supabaseBucket), Prefix: aws.String(prefix),
		})
		for pages.HasMorePages() {
			page, err := pages.NextPage(ctx)
			if err != nil {
				return fmt.Errorf("list %s: %w", folder, err)
			}
			for _, item := range page.Contents {
				if _, err := s.supabaseClient.DeleteObject(ctx, &s3.DeleteObjectInput{
					Bucket: aws.String(s.supabaseBucket), Key: item.Key,
				}); err != nil {
					return fmt.Errorf("delete %s object: %w", folder, err)
				}
			}
		}
	}
	// B2 retains old versions and delete markers, so remove each version explicitly.
	input := &s3.ListObjectVersionsInput{
		Bucket: aws.String(s.b2Bucket), Prefix: aws.String("originals/" + id.String() + "/"),
	}
	for {
		page, err := s.b2Client.ListObjectVersions(ctx, input)
		if err != nil {
			return fmt.Errorf("list original versions: %w", err)
		}
		remove := func(key, version *string) error {
			_, err := s.b2Client.DeleteObject(ctx, &s3.DeleteObjectInput{
				Bucket: input.Bucket, Key: key, VersionId: version,
			})
			return err
		}
		for _, item := range page.Versions {
			if err := remove(item.Key, item.VersionId); err != nil {
				return fmt.Errorf("delete original version: %w", err)
			}
		}
		for _, item := range page.DeleteMarkers {
			if err := remove(item.Key, item.VersionId); err != nil {
				return fmt.Errorf("delete original marker: %w", err)
			}
		}
		if !aws.ToBool(page.IsTruncated) {
			return nil
		}
		input.KeyMarker = page.NextKeyMarker
		input.VersionIdMarker = page.NextVersionIdMarker
	}
}
